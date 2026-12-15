package app.unimanager.hwr;

import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Receives the upcoming lectures from the web app and refreshes the home screen widget. */
@CapacitorPlugin(name = "WidgetBridge")
public class WidgetBridgePlugin extends Plugin {

    @PluginMethod
    public void update(PluginCall call) {
        Context ctx = getContext();
        String json = call.getString("json", "[]");
        ctx.getSharedPreferences(NextLectureWidget.PREFS, Context.MODE_PRIVATE).edit().putString(NextLectureWidget.KEY, json).apply();
        AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
        int[] ids = mgr.getAppWidgetIds(new ComponentName(ctx, NextLectureWidget.class));
        for (int id : ids) NextLectureWidget.render(ctx, mgr, id);
        call.resolve();
    }
}
