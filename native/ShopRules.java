package com.archive.myclothes;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 쇼핑몰 규칙 지키기: 앱이 꺼져 있을 때 도는 재고 확인도 앱 화면(www/real.js)과 같은 규칙으로 읽어요.
 *  - robots.txt가 막은 주소는 안 읽어요. robots.txt를 못 읽었으면(인터넷 · 서버 오류) 이번에는 그 쇼핑몰을 건너뛰어요
 *  - 같은 쇼핑몰에는 1.2초에 한 번만 (쇼핑몰이 더 천천히 오라고 했으면 최대 10초)
 *  - '요청이 너무 많다'(429)고 하면 정해 준 시간(없으면 1시간) 동안 쉬어요
 *  - 다른 쇼핑몰로 넘어가는 주소는 따라가지 않아요
 * 안드로이드 부품을 쓰지 않아서 PC와 GitHub에서도 시험할 수 있어요 (tests/ShopRulesTest.java)
 */
final class ShopRules {
    /** 쉬는 쇼핑몰 기억 (폰에서는 앱 저장소에 남겨요) */
    interface Memory { long until(String host); void rest(String host, long until); }
    static final class Robots { final List<String> dis = new ArrayList<>(), allow = new ArrayList<>(); double delay = 0; }
    /** 규칙 때문에 읽지 않은 경우 */
    static final class Blocked extends IOException { Blocked(String m) { super(m); } }
    static final class Status extends IOException { final int code; Status(int c) { super("HTTP " + c); code = c; } }

    static final long GAP = 1200, HOUR = 3600_000L;
    private final String ua; private final Memory mem;
    private final Map<String, Robots> robots = new HashMap<>();
    private final Set<String> unknown = new HashSet<>();
    private final Map<String, Long> last = new HashMap<>();
    ShopRules(String ua, Memory mem) { this.ua = ua; this.mem = mem; }

    // ---------- robots.txt ----------
    /** 이어진 User-agent 줄은 한 묶음 · 모두(*) 규칙과 이 앱(ArchiveApp) 규칙을 둘 다 지켜요 */
    static Robots parse(String txt) {
        Robots r = new Robots(); boolean on = false, names = false;
        for (String raw : (txt == null ? "" : txt).replace("\uFEFF", "").split("\r\n|\r|\n")) {
            Matcher m = Pattern.compile("^([A-Za-z-]+)\\s*:\\s*(.*)$").matcher(raw.replaceAll("#.*", "").trim());
            if (!m.find()) continue;
            String k = m.group(1).toLowerCase(Locale.ROOT), v = m.group(2).trim();
            if (k.equals("user-agent")) { boolean me = v.equals("*") || v.toLowerCase(Locale.ROOT).startsWith("archiveapp"); on = names ? on || me : me; names = true; continue; }
            if (!k.equals("allow") && !k.equals("disallow") && !k.equals("crawl-delay")) continue;
            names = false; if (!on) continue;
            if (k.equals("crawl-delay")) { try { r.delay = Math.max(r.delay, Math.min(Double.parseDouble(v), 10)); } catch (NumberFormatException ignored) {} }
            else if (!v.isEmpty()) (k.equals("allow") ? r.allow : r.dis).add(v);
        }
        return r;
    }
    /** 한글 주소는 풀어서 비교해요 (%EC%83%81 = 상) · 주소에서 뜻이 있는 기호는 그대로 둬요 */
    static String plain(String s) {
        StringBuilder b = new StringBuilder(); int i = 0;
        while (i < s.length()) {
            if (s.charAt(i) != '%') { b.append(s.charAt(i++)); continue; }
            ByteArrayOutputStream run = new ByteArrayOutputStream(); int j = i;
            while (j + 2 < s.length() && s.charAt(j) == '%' && s.substring(j + 1, j + 3).matches("[0-9A-Fa-f]{2}")) { run.write(Integer.parseInt(s.substring(j + 1, j + 3), 16)); j += 3; }
            if (j == i) { b.append(s.charAt(i++)); continue; }
            try {
                String d = StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(run.toByteArray())).toString();
                for (char c : d.toCharArray()) { if (";/?:@&=+$,#".indexOf(c) >= 0) b.append(String.format("%%%02X", (int) c)); else b.append(c); }
            } catch (CharacterCodingException e) { b.append(s, i, j); }
            i = j;
        }
        return b.toString();
    }
    private static int hit(List<String> rules, String path) {
        int best = -1;
        for (String p0 : rules) {
            String p = plain(p0); if (!p.startsWith("/") && !p.startsWith("*")) p = "/" + p;
            boolean end = p.endsWith("$"); String body = end ? p.substring(0, p.length() - 1) : p;
            StringBuilder re = new StringBuilder("^");
            for (String part : body.split("\\*", -1)) { if (re.length() > 1) re.append(".*"); if (!part.isEmpty()) re.append(Pattern.quote(part)); else if (re.length() == 1) re.append("(?:)"); }
            if (end) re.append("$");
            if (Pattern.compile(re.toString(), Pattern.DOTALL).matcher(path).find()) best = Math.max(best, p.length());
        }
        return best;
    }
    /** 더 길게(자세히) 적힌 규칙이 이겨요 · 길이가 같으면 허용 */
    static boolean allowed(Robots r, String path) { String p = plain(path == null || path.isEmpty() ? "/" : path); int d = hit(r.dis, p); return d < 0 || hit(r.allow, p) >= d; }

    // ---------- 페이지 읽기 ----------
    static String site(String host) { return host.toLowerCase(Locale.ROOT).replaceFirst("^(www|m)\\.", ""); }
    private static String origin(URL u) { return u.getProtocol() + "://" + u.getHost() + (u.getPort() > 0 ? ":" + u.getPort() : ""); }
    String get(String url) throws IOException { return fetch(url, false); }

    private Robots robotsOf(URL u) throws IOException {
        String o = origin(u); Robots r = robots.get(o); if (r != null) return r;
        if (unknown.contains(o)) throw new Blocked("robots.txt를 확인하지 못함");
        try { r = parse(fetch(o + "/robots.txt", true)); }
        catch (Status e) { if (e.code >= 500) { unknown.add(o); throw new Blocked("robots.txt를 확인하지 못함"); } r = new Robots(); /* 없는 쇼핑몰(404 등)은 모두 허용 */ }
        catch (IOException e) { unknown.add(o); throw new Blocked("robots.txt를 확인하지 못함"); }
        robots.put(o, r); return r;
    }
    private void turn(String host, double delaySec) {
        long gap = Math.max(GAP, (long) (delaySec * 1000)), now = System.currentTimeMillis(), next = Math.max(now, (last.containsKey(host) ? last.get(host) : 0) + gap);
        if (next > now) try { Thread.sleep(next - now); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
        last.put(host, next);
    }
    private String fetch(String url, boolean robotsFile) throws IOException {
        URL u = new URL(url); String home = site(u.getHost());
        for (int hop = 0; hop < 5; hop++) {
            String host = u.getHost().toLowerCase(Locale.ROOT);
            if (!u.getProtocol().startsWith("http") || !site(host).equals(home)) throw new Blocked("다른 쇼핑몰로 넘어가는 주소");
            if (mem.until(site(host)) > System.currentTimeMillis()) throw new Blocked("쉬는 중인 쇼핑몰");
            Robots rb = robotsFile ? null : robotsOf(u);
            if (rb != null && !allowed(rb, u.getFile())) throw new Blocked("robots.txt가 막은 주소");
            turn(host, rb == null ? 0 : rb.delay);
            HttpURLConnection h = (HttpURLConnection) u.openConnection();
            h.setInstanceFollowRedirects(false); h.setConnectTimeout(15000); h.setReadTimeout(20000);
            h.setRequestProperty("User-Agent", ua); h.setRequestProperty("Accept-Language", "ko-KR,ko;q=0.9,ja;q=0.7,en;q=0.6");
            try {
                int st = h.getResponseCode(); String after = h.getHeaderField("Retry-After"), to = h.getHeaderField("Location");
                if (st == 429 || st == 503 && after != null) {
                    long wait = HOUR; try { long s = Long.parseLong(after.trim()); if (s > 0 && s < 86400) wait = s * 1000; } catch (Exception ignored) {}
                    mem.rest(site(host), System.currentTimeMillis() + wait); throw new Blocked("쇼핑몰이 쉬어 달래요");
                }
                if (st >= 300 && st < 400 && to != null) { u = new URL(u, to); continue; }
                if (st >= 400) throw new Status(st);
                return body(h);
            } finally { h.disconnect(); }
        }
        throw new Blocked("주소가 계속 넘어가요");
    }
    /** 오래된 쇼핑몰(EUC-KR · Shift_JIS 등)도 글자가 안 깨지게, 페이지에 적힌 문자셋으로 읽어요 · 최대 3MB */
    private static String body(HttpURLConnection h) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (InputStream in = h.getInputStream()) { byte[] buf = new byte[16384]; int n; while ((n = in.read(buf)) > 0 && out.size() < 3_000_000) out.write(buf, 0, n); }
        byte[] b = out.toByteArray();
        return new String(b, charset(h.getContentType(), new String(b, 0, Math.min(b.length, 6000), StandardCharsets.ISO_8859_1)));
    }
    /** 가격 글자 → 숫자 ("$115.50" → 115.5 · "₩1,380,000" → 1380000) */
    static double priceNum(String p) {
        if (p == null) return 0;
        Matcher m = Pattern.compile("\\.(\\d{1,2})\\D*$").matcher(p); boolean dec = m.find();
        String n = (dec ? p.substring(0, m.start()) : p).replaceAll("[^\\d]", "");
        try { return Double.parseDouble((n.isEmpty() ? "0" : n) + (dec ? "." + m.group(1) : "")); } catch (NumberFormatException e) { return 0; }
    }
    private static String curOf(String p) { return p == null ? "" : p.replaceAll("\\d(?s:.*)$", "").trim(); }
    /** 가격이 내려갔나: 같은 통화끼리만 비교해요 (target = 그 통화로 바꾼 목표 가격 · 0이면 조금만 내려가도) */
    static boolean priceDrop(String was, String now, double target) {
        double a = priceNum(was), b = priceNum(now);
        return a > 0 && b > 0 && b < a && curOf(was).equals(curOf(now)) && (!(target > 0) || b <= target);
    }
    static Charset charset(String type, String head) {
        Matcher m = Pattern.compile("charset=[\"']?([\\w-]+)", Pattern.CASE_INSENSITIVE).matcher(type == null ? "" : type);
        if (!m.find()) { m = Pattern.compile("<meta[^>]+charset\\s*=\\s*[\"']?([\\w-]+)", Pattern.CASE_INSENSITIVE).matcher(head == null ? "" : head); if (!m.find()) return StandardCharsets.UTF_8; }
        String c = m.group(1).toLowerCase(Locale.ROOT);
        String use = c.matches("euc-kr|ks_c_5601-1987|cp949|x-windows-949|ksc5601|windows-949") ? "EUC-KR" : c.matches("shift_jis|shift-jis|sjis|x-sjis|ms_kanji|cp932|windows-31j") ? "Shift_JIS" : c.equals("euc-jp") ? "EUC-JP" : "UTF-8";
        try { return Charset.forName(use); } catch (Exception e) { return StandardCharsets.UTF_8; }
    }
}
