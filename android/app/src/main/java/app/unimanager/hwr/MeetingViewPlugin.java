package app.unimanager.hwr;

import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.provider.Settings;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** In-app BBB meeting (MeetingActivity + foreground service) and the focus/DND toggle. */
@CapacitorPlugin(name = "MeetingView")
public class MeetingViewPlugin extends Plugin {

    @PluginMethod
    public void open(PluginCall call) {
        String url = call.getString("url");
        if (url == null || !url.startsWith("https://")) {
            call.reject("Ungültiger Meeting-Link");
            return;
        }
        Intent i = new Intent(getContext(), MeetingActivity.class)
            .putExtra(MeetingActivity.EXTRA_URL, url)
            .putExtra(MeetingActivity.EXTRA_CODE, call.getString("code", ""))
            .putExtra(MeetingActivity.EXTRA_TITLE, call.getString("title", "Online-Vorlesung"));
        getActivity().startActivity(i);
        call.resolve();
    }

    @PluginMethod
    public void setDnd(PluginCall call) {
        NotificationManager nm = (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
        JSObject r = new JSObject();
        if (nm == null || !nm.isNotificationPolicyAccessGranted()) {
            Intent i = new Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            r.put("ok", false);
            call.resolve(r);
            return;
        }
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", true));
        nm.setInterruptionFilter(on ? NotificationManager.INTERRUPTION_FILTER_PRIORITY : NotificationManager.INTERRUPTION_FILTER_ALL);
        r.put("ok", true);
        call.resolve(r);
    }
}
