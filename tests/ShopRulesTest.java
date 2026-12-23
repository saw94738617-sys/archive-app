package com.archive.myclothes;

import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** 폰이 혼자 도는 재고 확인의 규칙(native/ShopRules.java) 시험 — 이 컴퓨터 안의 가짜 쇼핑몰로만 해요. 결과를 한 줄씩 "이름=값"으로 적어요 */
public class ShopRulesTest {
    static final List<String> log = Collections.synchronizedList(new ArrayList<>());
    static final Map<String, Object[]> page = new HashMap<>(); // 주소 → {상태, 내용, 머리말 이름, 머리말 값, 문자셋}
    static final Map<String, Long> rest = new HashMap<>();
    static ShopRules web() {
        return new ShopRules("ArchiveApp-test", new ShopRules.Memory() {
            public long until(String h) { return rest.getOrDefault(h, 0L); }
            public void rest(String h, long t) { rest.put(h, t); }
        });
    }
    static int start() throws Exception {
        HttpServer s = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0); int port = s.getAddress().getPort();
        s.createContext("/", x -> {
            String u = x.getRequestURI().toString(); log.add(port + u); Object[] p = page.get(port + u); if (p == null) p = new Object[]{404, ""};
            if (p.length > 3 && p[2] != null) x.getResponseHeaders().add((String) p[2], (String) p[3]);
            byte[] b = ((String) p[1]).getBytes(p.length > 4 ? (String) p[4] : "UTF-8"); x.sendResponseHeaders((Integer) p[0], b.length == 0 ? -1 : b.length); if (b.length > 0) x.getResponseBody().write(b); x.close();
        });
        s.start(); return port;
    }
    static String get(ShopRules w, String u) { try { return w.get(u); } catch (Exception e) { return e.getClass().getSimpleName() + ":" + e.getMessage(); } }
    static void out(String k, Object v) { System.out.println(k + "=" + v); }

    public static void main(String[] a) throws Exception {
        System.setOut(new java.io.PrintStream(System.out, true, "UTF-8"));
        String multi = "\uFEFFUser-agent: *\nUser-agent: OtherBot\nDisallow: /goods/\nAllow: /goods/ok\n\nUser-agent: BadBot\nDisallow: /";
        out("묶음", ShopRules.allowed(ShopRules.parse(multi), "/goods/1") + "," + ShopRules.allowed(ShopRules.parse(multi), "/goods/ok1") + "," + ShopRules.allowed(ShopRules.parse(multi), "/shop/1"));
        out("앱이름", ShopRules.allowed(ShopRules.parse("User-agent: ArchiveApp\nDisallow: /"), "/p") + "," + ShopRules.allowed(ShopRules.parse("User-agent: Googlebot\nDisallow: /"), "/p"));
        out("모양", ShopRules.allowed(ShopRules.parse("User-agent: *\nDisallow: /*.php$\nDisallow: /*?sort="), "/a/b.php") + "," + ShopRules.allowed(ShopRules.parse("User-agent: *\nDisallow: /*.php$"), "/a/b.php?x=1") + "," + ShopRules.allowed(ShopRules.parse("User-agent: *\nDisallow: /*?sort="), "/list?sort=1"));
        out("한글", ShopRules.allowed(ShopRules.parse("User-agent: *\nDisallow: /상품/"), "/%EC%83%81%ED%92%88/1") + "," + ShopRules.allowed(ShopRules.parse("User-agent: *\nDisallow: /%ec%83%81%ed%92%88/"), "/상품/1") + "," + ShopRules.plain("/a%2Fb%EC%83%81"));

        int p1 = start(), p2 = start(); String A = "http://127.0.0.1:" + p1, B = "http://localhost:" + p2;
        page.put(p1 + "/robots.txt", new Object[]{200, "User-agent: *\nDisallow: /secret/"});
        page.put(p1 + "/goods/1", new Object[]{200, "one"}); page.put(p1 + "/goods/2", new Object[]{200, "two"}); page.put(p1 + "/secret/1", new Object[]{200, "SECRET"});
        page.put(p1 + "/go-secret", new Object[]{302, "", "Location", "/secret/1"}); page.put(p1 + "/go-ok", new Object[]{302, "", "Location", "/goods/2"}); page.put(p1 + "/go-other", new Object[]{302, "", "Location", B + "/x"});
        page.put(p1 + "/kr", new Object[]{200, "<meta charset=euc-kr>품절", "X", "1", "EUC-KR"});
        ShopRules w = web(); long t0 = System.nanoTime();
        out("보통", get(w, A + "/goods/1") + "," + get(w, A + "/goods/2")); out("간격", (System.nanoTime() - t0) / 1_000_000 >= 2300);
        out("막힘", get(w, A + "/secret/1")); out("막힌 곳으로 넘어감", get(w, A + "/go-secret")); out("같은 곳으로 넘어감", get(w, A + "/go-ok")); out("다른 곳으로 넘어감", get(w, A + "/go-other"));
        out("옛 문자셋", get(w, A + "/kr").contains("품절")); out("비밀 주소 접속", log.contains(p1 + "/secret/1")); out("다른 쇼핑몰 접속", log.stream().anyMatch(x -> x.startsWith("" + p2)));
        out("robots 읽은 횟수", log.stream().filter(x -> x.equals(p1 + "/robots.txt")).count());

        page.put(p2 + "/p", new Object[]{200, "page"}); out("robots 없음(404)", get(web(), B + "/p"));
        page.put(p2 + "/robots.txt", new Object[]{500, ""}); ShopRules w2 = web(); log.clear(); out("robots 서버 오류", get(w2, B + "/p") + " / " + get(w2, B + "/p")); out("그때 상품 접속", log.contains(p2 + "/p"));
        page.put(p2 + "/robots.txt", new Object[]{200, ""}); page.put(p2 + "/p", new Object[]{429, "", "Retry-After", "120"}); log.clear(); out("429", get(web(), B + "/p") + " / " + get(web(), B + "/p"));
        out("429 접속 횟수", log.stream().filter(x -> x.equals(p2 + "/p")).count()); long left = rest.get("localhost") - System.currentTimeMillis(); out("쉬는 시간", left > 100_000 && left <= 120_000);
        out("연결 안 됨", get(web(), "http://127.0.0.1:1/p"));
        out("가격 숫자", ShopRules.priceNum("$115.50") + "," + ShopRules.priceNum("₩1,380,000") + "," + ShopRules.priceNum("") + "," + ShopRules.priceNum("CNY 500"));
        out("가격 내림", ShopRules.priceDrop("$120", "$115.50", 0) + "," + ShopRules.priceDrop("$115.50", "$120", 0) + "," + ShopRules.priceDrop("₩150,000", "$99", 0)
            + "," + ShopRules.priceDrop("₩150,000", "₩140,000", 100000) + "," + ShopRules.priceDrop("₩150,000", "₩99,000", 100000)); System.exit(0);
    }
}
