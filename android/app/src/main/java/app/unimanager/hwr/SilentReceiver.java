package app.unimanager.hwr;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.AudioManager;

/** Lecture start: ringer → vibrate (previous mode saved). Lecture end: restore, unless the user changed it meanwhile. */
public class SilentReceiver extends BroadcastReceiver {
    static final String ACTION_ON = "app.unimanager.hwr.SILENT_ON";
    static final String ACTION_OFF = "app.unimanager.hwr.SILENT_OFF";

    @Override
    public void onReceive(Context ctx, Intent intent) {
        AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
        SharedPreferences prefs = ctx.getSharedPreferences(SilentModePlugin.PREFS, Context.MODE_PRIVATE);
        try {
            if (ACTION_ON.equals(intent.getAction())) {
                int mode = am.getRingerMode();
                if (mode == AudioManager.RINGER_MODE_NORMAL) {
                    prefs.edit().putInt("prev", mode).apply();
                    am.setRingerMode(AudioManager.RINGER_MODE_VIBRATE);
                }
            } else if (ACTION_OFF.equals(intent.getAction())) {
                int prev = prefs.getInt("prev", -1);
                if (prev >= 0 && am.getRingerMode() == AudioManager.RINGER_MODE_VIBRATE) am.setRingerMode(prev);
                prefs.edit().remove("prev").apply();
            }
        } catch (SecurityException ignored) {
            // No "Nicht stören" access – nothing changed.
        }
    }
}
