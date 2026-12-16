package app.unimanager.hwr;

import android.app.AlarmManager;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.provider.Settings;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

/** Auto-silent during in-person lectures: AlarmManager → SilentReceiver switches the ringer and restores it afterwards. */
@CapacitorPlugin(name = "SilentMode")
public class SilentModePlugin extends Plugin {
    static final String PREFS = "hwr_silent";
    private static final int BASE = 9100;

    @PluginMethod
    public void schedule(PluginCall call) {
        Context ctx = getContext();
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        int old = prefs.getInt("count", 0);
        for (int i = 0; i < old * 2; i++) am.cancel(pending(ctx, BASE + i, null));
        JSArray windows = call.getArray("windows", new JSArray());
        int n = 0;
        try {
            for (int i = 0; i < windows.length() && n < 60; i++) {
                JSONObject w = windows.getJSONObject(i);
                long start = w.getLong("start") * 1000L;
                long end = w.getLong("end") * 1000L;
                if (end < System.currentTimeMillis()) continue;
                set(am, Math.max(start, System.currentTimeMillis() + 1000), pending(ctx, BASE + n * 2, SilentReceiver.ACTION_ON));
                set(am, end, pending(ctx, BASE + n * 2 + 1, SilentReceiver.ACTION_OFF));
                n++;
            }
        } catch (Exception e) {
            call.reject("Ungültiger Zeitplan", e);
            return;
        }
        prefs.edit().putInt("count", n).apply();
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        boolean access = Build.VERSION.SDK_INT < Build.VERSION_CODES.M || nm.isNotificationPolicyAccessGranted();
        if (n > 0 && !access) {
            Intent i = new Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            try { ctx.startActivity(i); } catch (Exception ignored) { }
        }
        JSObject ret = new JSObject();
        ret.put("ok", access);
        ret.put("scheduled", n);
        if (!access) ret.put("reason", "„Nicht stören“-Zugriff fehlt");
        call.resolve(ret);
    }

    private static void set(AlarmManager am, long at, PendingIntent pi) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !am.canScheduleExactAlarms()) {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
        } else {
            am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
        }
    }

    private static PendingIntent pending(Context ctx, int code, String action) {
        Intent i = new Intent(ctx, SilentReceiver.class);
        if (action != null) i.setAction(action);
        return PendingIntent.getBroadcast(ctx, code, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
}
