package com.archive.myclothes;

import android.app.Activity;
import android.content.Context;
import android.os.Build;
import android.view.WindowManager;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** 최근 앱 화면에서 내용 가리기. 앱이 켜지는 순간부터 가려지게 고른 값을 폰에 기억해요. */
@CapacitorPlugin(name = "ArchiveScreen")
public class ArchiveScreenPlugin extends Plugin {
    private static final String KEY = "hideRecents";

    static boolean saved(Context c) {
        return c.getSharedPreferences(AlertWorker.PREF, Context.MODE_PRIVATE).getBoolean(KEY, true);
    }

    /** 안드로이드 13 이상은 최근 앱 화면만 가리고, 12 이하는 그 기능이 없어서 화면 캡처까지 같이 막는 방법을 써요 */
    static void apply(Activity a, boolean hide) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) a.setRecentsScreenshotEnabled(!hide);
        else if (hide) a.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        else a.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
    }

    @PluginMethod
    public void hideRecents(PluginCall call) {
        final boolean on = Boolean.TRUE.equals(call.getBoolean("on", true));
        getContext().getSharedPreferences(AlertWorker.PREF, Context.MODE_PRIVATE).edit().putBoolean(KEY, on).apply();
        getActivity().runOnUiThread(() -> { apply(getActivity(), on); call.resolve(); });
    }
}
