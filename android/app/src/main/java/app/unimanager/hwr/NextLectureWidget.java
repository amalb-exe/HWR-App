package app.unimanager.hwr;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.SystemClock;
import android.view.View;
import android.widget.RemoteViews;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONObject;

/** Home screen widget: next lecture, room, countdown and a direct "Beitreten" button (BBB/Teams). */
public class NextLectureWidget extends AppWidgetProvider {
    static final String PREFS = "hwr_widget";
    static final String KEY = "lectures";

    @Override
    public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        for (int id : ids) render(ctx, mgr, id);
    }

    static JSONObject next(Context ctx) {
        try {
            JSONArray list = new JSONArray(ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, "[]"));
            long now = System.currentTimeMillis() / 1000;
            for (int i = 0; i < list.length(); i++) {
                JSONObject o = list.getJSONObject(i);
                if (o.optLong("end") > now) return o;
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    static void render(Context ctx, AppWidgetManager mgr, int id) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_next_lecture);
        Intent launch = ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
        if (launch != null) {
            v.setOnClickPendingIntent(R.id.widget_root, PendingIntent.getActivity(ctx, 0, launch, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        }
        JSONObject o = next(ctx);
        if (o == null) {
            v.setTextViewText(R.id.widget_title, "Keine anstehende Vorlesung");
            v.setTextViewText(R.id.widget_meta, "HWR App öffnen zum Aktualisieren");
            v.setViewVisibility(R.id.widget_countdown, View.GONE);
            v.setViewVisibility(R.id.widget_join, View.GONE);
            v.setViewVisibility(R.id.widget_code, View.GONE);
            mgr.updateAppWidget(id, v);
            return;
        }
        long now = System.currentTimeMillis() / 1000;
        long start = o.optLong("start");
        SimpleDateFormat fmt = new SimpleDateFormat("EEE HH:mm", Locale.GERMANY);
        fmt.setTimeZone(TimeZone.getTimeZone("Europe/Berlin"));
        String room = o.optString("room", "");
        v.setTextViewText(R.id.widget_title, o.optString("title", ""));
        v.setTextViewText(R.id.widget_meta, fmt.format(new Date(start * 1000)) + (room.isEmpty() ? "" : " · " + room));
        v.setViewVisibility(R.id.widget_countdown, View.VISIBLE);
        if (start > now) {
            v.setChronometer(R.id.widget_countdown, SystemClock.elapsedRealtime() + (start - now) * 1000, "in %s", true);
            v.setChronometerCountDown(R.id.widget_countdown, true);
        } else {
            v.setChronometer(R.id.widget_countdown, SystemClock.elapsedRealtime() - (now - start) * 1000, "läuft seit %s", true);
            v.setChronometerCountDown(R.id.widget_countdown, false);
        }
        String url = o.optString("url", "");
        if (!url.isEmpty()) {
            Intent join = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            v.setOnClickPendingIntent(R.id.widget_join, PendingIntent.getActivity(ctx, 1, join, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
            v.setTextViewText(R.id.widget_join, url.contains("teams") ? "Teams beitreten" : "Beitreten");
            v.setViewVisibility(R.id.widget_join, View.VISIBLE);
        } else {
            v.setViewVisibility(R.id.widget_join, View.GONE);
        }
        String code = o.optString("code", "");
        v.setTextViewText(R.id.widget_code, "Code: " + code);
        v.setViewVisibility(R.id.widget_code, code.isEmpty() || url.isEmpty() ? View.GONE : View.VISIBLE);
        mgr.updateAppWidget(id, v);
    }
}
