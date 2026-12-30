package com.damacbigv.tiktokrecipestudio;

import android.content.Context;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Native Android Print / Save-as-PDF plugin backed by PrintManager + WebView.
 * Android WebView ignores JS `window.print()`, so this opens the real Android
 * Print / Save-as-PDF dialog with US Letter pagination and wireless printers.
 */
@CapacitorPlugin(name = "PdfPrint")
public class PdfPrintPlugin extends Plugin {
    // Keep a reference until printing starts so GC doesn't collect the off-screen WebView
    private WebView activePrintWebView = null;

    @PluginMethod
    public void printHtml(PluginCall call) {
        final String html = call.getString("html", "");
        final String jobName = call.getString("jobName", "TikTok Recipe");
        if (html == null || html.trim().isEmpty()) {
            call.reject("Missing recipe HTML.");
            return;
        }

        getActivity().runOnUiThread(() -> {
            try {
                WebView webView = new WebView(getContext());
                webView.getSettings().setJavaScriptEnabled(false);
                webView.getSettings().setAllowFileAccess(false);
                webView.getSettings().setAllowContentAccess(false);
                webView.setWebViewClient(new WebViewClient() {
                    @Override
                    public void onPageFinished(WebView view, String url) {
                        PrintManager printManager =
                            (PrintManager) getActivity().getSystemService(Context.PRINT_SERVICE);
                        if (printManager == null) {
                            activePrintWebView = null;
                            call.reject("Android Print service is unavailable on this device.");
                            return;
                        }
                        PrintDocumentAdapter adapter = view.createPrintDocumentAdapter(jobName);
                        PrintAttributes attrs = new PrintAttributes.Builder()
                            .setMediaSize(PrintAttributes.MediaSize.NA_LETTER)
                            .setColorMode(PrintAttributes.COLOR_MODE_COLOR)
                            .setMinMargins(PrintAttributes.Margins.NO_MARGINS)
                            .build();
                        printManager.print(jobName, adapter, attrs);
                        call.resolve();
                    }
                });
                activePrintWebView = webView;
                webView.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null);
            } catch (Exception e) {
                activePrintWebView = null;
                call.reject("Could not open print dialog: " + e.getMessage());
            }
        });
    }
}
