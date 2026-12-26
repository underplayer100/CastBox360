package com.castbox360;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.TextView;

import java.util.ArrayList;

public final class MainActivity extends Activity {
    private final Handler clock = new Handler();
    private Button cast;
    private TextView status;
    private CheckBox sound;
    private EditText address;

    private final Runnable refresh = this::refresh;

    private void refresh() {
        int m = CastService.message;
        cast.setText(CastService.running ? R.string.stop : R.string.start);
        String s = m == 0 ? "" : m == R.string.casting ? getString(m, CastService.fps) : getString(m);
        if (m == R.string.casting && CastService.speed < 1.2f)
            s += "\n" + getString(R.string.slow);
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
        address.setText(getPreferences(MODE_PRIVATE).getString("address", ""));
        cast.setOnClickListener(v -> {
            if (CastService.running)
                startService(new Intent(this, CastService.class).setAction(CastService.STOP));
            else
                permissions();
        });
        if (!CastService.running)
            CastService.unmute(this); // only does something after a crash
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
                .putBoolean("sound", sound.isChecked()).apply();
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
        startActivityForResult(((MediaProjectionManager) getSystemService(MEDIA_PROJECTION_SERVICE)).createScreenCaptureIntent(), 2);
    }

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        if (result != RESULT_OK || data == null) {
            CastService.message = R.string.refused;
            return;
        }
        boolean withSound = sound.isChecked() && Build.VERSION.SDK_INT >= 29
                && checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
        Intent i = new Intent(this, CastService.class).putExtra(CastService.RESULT, result).putExtra(CastService.DATA, data)
                .putExtra(CastService.IP, address.getText().toString().trim()).putExtra(CastService.SOUND, withSound);
        if (Build.VERSION.SDK_INT >= 26)
            startForegroundService(i);
        else
            startService(i);
    }
}
