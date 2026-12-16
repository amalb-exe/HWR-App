package app.unimanager.hwr;

import android.Manifest;
import android.app.AlertDialog;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.Gravity;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.activity.OnBackPressedCallback;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONObject;

/**
 * BigBlueButton inside the app: WebView with mic/camera, kept alive by MeetingService
 * (foreground service + wake lock). The WebView is deliberately not paused in onPause, so
 * audio continues with the screen off or the app in the background.
 */
public class MeetingActivity extends AppCompatActivity {

    static final String EXTRA_URL = "url";
    static final String EXTRA_CODE = "code";
    static final String EXTRA_TITLE = "title";
    static final String ACTION_FINISH = "app.unimanager.hwr.MEETING_FINISH";
    private static final int REQ_MEDIA = 4711;

    private WebView web;
    private PermissionRequest pending;
    private String code = "";
    private String title = "Online-Vorlesung";

    private final BroadcastReceiver finisher = new BroadcastReceiver() {
        @Override
        public void onReceive(Context c, Intent i) {
            finish();
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        String url = getIntent().getStringExtra(EXTRA_URL);
        if (url == null) {
            finish();
            return;
        }
        code = getIntent().getStringExtra(EXTRA_CODE) != null ? getIntent().getStringExtra(EXTRA_CODE) : "";
        if (getIntent().getStringExtra(EXTRA_TITLE) != null) title = getIntent().getStringExtra(EXTRA_TITLE);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setFitsSystemWindows(true);
        root.setBackgroundColor(Color.rgb(24, 24, 27));

        LinearLayout bar = new LinearLayout(this);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setPadding(32, 16, 16, 16);
        TextView label = new TextView(this);
        label.setText(title);
        label.setTextColor(Color.WHITE);
        label.setSingleLine(true);
        bar.addView(label, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        Button end = new Button(this);
        end.setText("Beenden");
        end.setOnClickListener(v -> finish());
        bar.addView(end);
        root.addView(bar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest request) {
                runOnUiThread(() -> handlePermission(request));
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                String scheme = u.getScheme();
                if ("https".equals(scheme) || "http".equals(scheme)) return false;
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, u));
                } catch (Exception ignored) {}
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                fillCode();
            }
        });
        root.addView(web, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        setContentView(root);

        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        ContextCompat.registerReceiver(this, finisher, new IntentFilter(ACTION_FINISH), ContextCompat.RECEIVER_NOT_EXPORTED);
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (web.canGoBack()) {
                    web.goBack();
                    return;
                }
                new AlertDialog.Builder(MeetingActivity.this)
                    .setTitle("Meeting verlassen?")
                    .setPositiveButton("Beenden", (d, w) -> finish())
                    .setNeutralButton("Im Hintergrund", (d, w) -> moveTaskToBack(true))
                    .setNegativeButton("Abbrechen", null)
                    .show();
            }
        });
        MeetingService.start(this, title);
        web.loadUrl(url);
    }

    /** Fills the BBB/Greenlight access code field (React-safe), retried while the page renders. */
    private void fillCode() {
        if (code.isEmpty()) return;
        String js = "(function(c){var n=0;function f(){var done=false;document.querySelectorAll('input').forEach(function(i){"
            + "var k=((i.name||'')+' '+(i.id||'')+' '+(i.placeholder||'')+' '+(i.getAttribute('aria-label')||'')).toLowerCase();"
            + "if(/access|code|zugang|passw|pin/.test(k)&&i.type!=='hidden'&&!i.value){var s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;"
            + "s.call(i,c);i.dispatchEvent(new Event('input',{bubbles:true}));i.dispatchEvent(new Event('change',{bubbles:true}));done=true;}});"
            + "if(!done&&n++<40)setTimeout(f,500);}f();})(" + JSONObject.quote(code) + ")";
        web.evaluateJavascript(js, null);
    }

    private void handlePermission(PermissionRequest request) {
        List<String> missing = new ArrayList<>();
        for (String r : request.getResources()) {
            String p = PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r) ? Manifest.permission.CAMERA
                : PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r) ? Manifest.permission.RECORD_AUDIO : null;
            if (p != null && ContextCompat.checkSelfPermission(this, p) != PackageManager.PERMISSION_GRANTED) missing.add(p);
        }
        if (missing.isEmpty()) {
            request.grant(request.getResources());
            return;
        }
        pending = request;
        ActivityCompat.requestPermissions(this, missing.toArray(new String[0]), REQ_MEDIA);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
        if (requestCode != REQ_MEDIA || pending == null) return;
        List<String> ok = new ArrayList<>();
        for (String r : pending.getResources()) {
            String p = PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r) ? Manifest.permission.CAMERA
                : PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r) ? Manifest.permission.RECORD_AUDIO : null;
            if (p == null || ContextCompat.checkSelfPermission(this, p) == PackageManager.PERMISSION_GRANTED) ok.add(r);
        }
        if (ok.isEmpty()) pending.deny();
        else pending.grant(ok.toArray(new String[0]));
        pending = null;
        // Microphone now allowed: upgrade the foreground service type.
        MeetingService.start(this, title);
    }

    @Override
    protected void onPause() {
        // Intentionally no web.onPause()/pauseTimers(): the meeting keeps running in the background.
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        try {
            unregisterReceiver(finisher);
        } catch (Exception ignored) {}
        MeetingService.stop(this);
        if (web != null) {
            web.loadUrl("about:blank");
            web.destroy();
        }
        super.onDestroy();
    }
}
