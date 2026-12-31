package com.damacbigv.tiktokrecipestudio;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
import com.google.android.play.core.splitcompat.SplitCompat;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;

public class MainActivity extends BridgeActivity {
    private static volatile String pendingSharedUrl = null;

    @Override
    protected void attachBaseContext(Context newBase) {
        super.attachBaseContext(newBase);
        SplitCompat.installActivity(this);
    }

    public static String consumePendingSharedUrl() {
        String url = pendingSharedUrl;
        pendingSharedUrl = null;
        return url;
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(SecureVaultPlugin.class);
        registerPlugin(TikTokExtractorPlugin.class);
        registerPlugin(PdfPrintPlugin.class);
        registerPlugin(GeminiNanoPlugin.class);
        registerPlugin(LocalGemmaPlugin.class);
        super.onCreate(savedInstanceState);
        captureIncomingIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        String captured = captureIncomingIntent(intent);
        if (captured != null && getBridge() != null) {
            try {
                String encoded = URLEncoder.encode(captured, StandardCharsets.UTF_8.name());
                Intent synth = new Intent(Intent.ACTION_VIEW, Uri.parse("tiktokrecipe://share?url=" + encoded));
                getBridge().onNewIntent(synth);
            } catch (Exception ignored) {
                // Pending URL remains queued for JS poll on resume
            }
        }
    }

    private String captureIncomingIntent(Intent intent) {
        if (intent == null) return null;
        String action = intent.getAction();
        String type = intent.getType();

        if (Intent.ACTION_SEND.equals(action) && type != null && type.startsWith("text/")) {
            String sharedText = intent.getStringExtra(Intent.EXTRA_TEXT);
            if (sharedText != null && !sharedText.trim().isEmpty()) {
                pendingSharedUrl = sharedText.trim();
                return pendingSharedUrl;
            }
        } else if (Intent.ACTION_VIEW.equals(action) && intent.getData() != null) {
            Uri data = intent.getData();
            String urlParam = data.getQueryParameter("url");
            if (urlParam != null && !urlParam.trim().isEmpty()) {
                pendingSharedUrl = urlParam.trim();
                return pendingSharedUrl;
            }
        }
        return null;
    }
}
