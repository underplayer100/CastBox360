package com.castbox360;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.projection.MediaProjectionManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.view.View;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.Spinner;
import android.widget.TextView;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class MainActivity extends Activity {
    private final Handler clock = new Handler();
    private Button cast;
    private TextView status;
    private CheckBox sound;
    private EditText address;
    private Spinner codec; // in the order of CastService.AUTO, FORCE_H264, FORCE_JPEG
    private View buttons;
    private Uri source; // the video to cast, or null for the whole phone

    private final Runnable refresh = this::refresh;

    private void refresh() {
        int m = CastService.message;
        cast.setText(CastService.running ? R.string.stop : R.string.start);
        String s = m == 0 ? "" : m == R.string.casting ? getString(m, CastService.fps) : getString(m);
        if (m == R.string.casting && CastService.speed < 1.2f)
            s += "\n" + getString(R.string.slow);
        buttons.setVisibility(CastService.running && CastService.single && m == R.string.casting ? View.VISIBLE : View.GONE);
        if (!s.contentEquals(status.getText()))
            status.setText(s);
        clock.postDelayed(refresh, 500);
    }

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        setContentView(R.layout.main);
        cast = (Button) findViewById(R.id.cast);
        status = (TextView) findViewById(R.id.status);
        sound = (CheckBox) findViewById(R.id.sound);
        address = (EditText) findViewById(R.id.address);
        if (Build.VERSION.SDK_INT >= 29) {
            sound.setChecked(getPreferences(MODE_PRIVATE).getBoolean("sound", true));
        } else {
            sound.setEnabled(false);
            sound.setText(R.string.old_sound);
        }
        CheckBox subtitles = (CheckBox) findViewById(R.id.subtitles);
        subtitles.setChecked(CastService.subtitles = getPreferences(MODE_PRIVATE).getBoolean("subtitles", false));
        subtitles.setOnCheckedChangeListener((v, on) -> {
            CastService.subtitles = on;
            getPreferences(MODE_PRIVATE).edit().putBoolean("subtitles", on).apply();
            if (CastService.running && CastService.single)
                order(CastService.SUBTITLES, 0);
        });
        codec = (Spinner) findViewById(R.id.codec);
        codec.setSelection(getPreferences(MODE_PRIVATE).getInt("codec", CastService.AUTO));
        address.setText(getPreferences(MODE_PRIVATE).getString("address", ""));
        cast.setOnClickListener(v -> {
            if (CastService.running)
                order(CastService.STOP, 0);
            else {
                source = null;
                permissions();
            }
        });
        buttons = findViewById(R.id.buttons);
        findViewById(R.id.back).setOnClickListener(v -> order(CastService.SEEK, -10));
        findViewById(R.id.toggle).setOnClickListener(v -> order(CastService.TOGGLE, 0));
        findViewById(R.id.forward).setOnClickListener(v -> order(CastService.SEEK, 10));
        findViewById(R.id.video).setOnClickListener(v -> startActivityForResult(
                new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("video/*"), 3));
        if (!CastService.running)
            CastService.unmute(this); // only does something after a crash
        checkUpdate();
        if (state == null)
            shared(getIntent());
    }

    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        shared(i);
    }

    /** "Share" in another app. */
    private void shared(Intent i) {
        if (i == null || !Intent.ACTION_SEND.equals(i.getAction()))
            return;
        Uri file = i.getParcelableExtra(Intent.EXTRA_STREAM), u = file != null ? file : Player.link(i.getStringExtra(Intent.EXTRA_TEXT));
        if (u != null)
            play(u);
        else
            CastService.message = R.string.no_link;
    }

    private void play(Uri u) {
        source = u;
        if (!CastService.running)
            permissions();
        else if (CastService.single) // the next video, without asking anything again
            startService(video(new Intent(this, CastService.class).setAction(CastService.OPEN)));
        else {
            order(CastService.STOP, 0);
            clock.postDelayed(() -> play(u), 300);
        }
    }

    private Intent video(Intent i) {
        if (source != null)
            i.setData(source);
        return source != null && "content".equals(source.getScheme()) ? i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION) : i;
    }

    private void order(String action, int value) {
        startService(new Intent(this, CastService.class).setAction(action).putExtra(CastService.SEEK, value));
    }

    /** Once a day, compares the version with the one on GitHub. */
    private void checkUpdate() {
        long now = System.currentTimeMillis();
        TextView update = (TextView) findViewById(R.id.update);
        update.setOnClickListener(v -> startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("https://github.com/underplayer100/CastBox360#update"))));
        new Thread(() -> {
            String latest = getPreferences(MODE_PRIVATE).getString("latest", "");
            if (now - getPreferences(MODE_PRIVATE).getLong("checked", 0) > 86400000L)
                try {
                    HttpURLConnection c = (HttpURLConnection) new URL("https://raw.githubusercontent.com/underplayer100/CastBox360/main/version.json").openConnection();
                    c.setConnectTimeout(5000);
                    c.setReadTimeout(5000);
                    byte[] b = new byte[2000];
                    int n = 0, r;
                    try (InputStream in = c.getInputStream()) {
                        while (n < b.length && (r = in.read(b, n, b.length - n)) > 0)
                            n += r;
                    }
                    Matcher m = Pattern.compile("\"android\"\\s*:\\s*\"([\\d.]+)\"").matcher(new String(b, 0, n, "UTF-8"));
                    if (m.find())
                        getPreferences(MODE_PRIVATE).edit().putString("latest", latest = m.group(1)).putLong("checked", now).apply();
                } catch (Exception ignored) { // no internet: next time
                }
            String found = latest;
            try {
                if (newer(found, getPackageManager().getPackageInfo(getPackageName(), 0).versionName))
                    runOnUiThread(() -> {
                        update.setText(getString(R.string.update, found));
                        update.setVisibility(View.VISIBLE);
                    });
            } catch (PackageManager.NameNotFoundException ignored) {
            }
        }, "update").start();
    }

    static boolean newer(String a, String b) {
        String[] x = a.split("\\."), y = b.split("\\.");
        for (int i = 0; i < 3; i++) {
            int p = i < x.length && !x[i].isEmpty() ? Integer.parseInt(x[i]) : 0, q = i < y.length ? Integer.parseInt(y[i]) : 0;
            if (p != q)
                return p > q;
        }
        return false;
    }

    @Override
    protected void onResume() {
        super.onResume();
        refresh();
    }

    @Override
    protected void onPause() {
        super.onPause();
        clock.removeCallbacks(refresh);
    }

    private void permissions() {
        getPreferences(MODE_PRIVATE).edit().putString("address", address.getText().toString().trim())
                .putBoolean("sound", sound.isChecked())
                .putInt("codec", codec.getSelectedItemPosition()).apply();
        if (Build.VERSION.SDK_INT >= 23) {
            ArrayList<String> ask = new ArrayList<>();
            if (Build.VERSION.SDK_INT >= 29 && sound.isChecked() && checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED)
                ask.add(Manifest.permission.RECORD_AUDIO);
            if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
                ask.add(Manifest.permission.POST_NOTIFICATIONS);
            if (!ask.isEmpty()) {
                requestPermissions(ask.toArray(new String[0]), 1);
                return;
            }
        }
        capture();
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] names, int[] results) {
        if (names.length > 0) // the cast also works without them: no sound, or no notification
            capture();
    }

    private void capture() {
        if (source != null && !withSound()) { // a single video needs no permission, only its sound does
            begin(RESULT_OK, null);
            return;
        }
        startActivityForResult(((MediaProjectionManager) getSystemService(MEDIA_PROJECTION_SERVICE)).createScreenCaptureIntent(), 2);
    }

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        if (code == 3) {
            if (result == RESULT_OK && data != null && data.getData() != null)
                play(data.getData());
            return;
        }
        if (result == RESULT_OK && data != null || source != null) // refused: the video plays without sound on the TV
            begin(result, result == RESULT_OK ? data : null);
        else
            CastService.message = R.string.refused;
    }

    private boolean withSound() {
        return sound.isChecked() && Build.VERSION.SDK_INT >= 29
                && checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
    }

    private void begin(int result, Intent data) {
        Intent i = video(new Intent(this, CastService.class)).putExtra(CastService.RESULT, result).putExtra(CastService.DATA, data)
                .putExtra(CastService.IP, address.getText().toString().trim()).putExtra(CastService.SOUND, withSound())
                .putExtra(CastService.CODEC, codec.getSelectedItemPosition());
        if (Build.VERSION.SDK_INT >= 26)
            startForegroundService(i);
        else
            startService(i);
    }
}
