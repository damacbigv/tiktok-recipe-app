package com.damacbigv.tiktokrecipestudio;

import android.content.Context;
import android.content.Intent;
import android.graphics.Canvas;
import android.graphics.pdf.PdfDocument;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.view.View;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.core.content.FileProvider;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;

/**
 * Native Android Print / Save-as-PDF plugin supporting both:
 *  - multipage: US Letter via Android PrintManager (print or Save as PDF)
 *  - continuous: Single seamless tall PDF page rendered via PdfDocument + Share/Save sheet
 */
@CapacitorPlugin(name = "PdfPrint")
public class PdfPrintPlugin extends Plugin {
    private WebView activePrintWebView = null;

    @PluginMethod
    public void printHtml(PluginCall call) {
        final String html = call.getString("html", "");
        final String jobName = call.getString("jobName", "TikTok Recipe");
        final String layout = call.getString("layout", "multipage");
        if (html == null || html.trim().isEmpty()) {
            call.reject("Missing recipe HTML.");
            return;
        }

        if ("continuous".equalsIgnoreCase(layout)) {
            exportContinuousPdf(call, html, jobName);
            return;
        }

        getActivity().runOnUiThread(() -> {
            try {
                WebView webView = createOffscreenWebView();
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

    private void exportContinuousPdf(PluginCall call, String html, String jobName) {
        getActivity().runOnUiThread(() -> {
            try {
                // Must be called before constructing the WebView so off-screen draw captures full height
                WebView.enableSlowWholeDocumentDraw();
                final int renderWidthPx = 816; // 8.5in @ 96dpi
                final int pdfWidthPt = 612;    // 8.5in @ 72pt/in

                WebView webView = createOffscreenWebView();
                webView.measure(
                    View.MeasureSpec.makeMeasureSpec(renderWidthPx, View.MeasureSpec.EXACTLY),
                    View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED)
                );
                webView.layout(0, 0, renderWidthPx, 1200);

                webView.setWebViewClient(new WebViewClient() {
                    @Override
                    public void onPageFinished(WebView view, String url) {
                        // Allow a brief layout pass so images and flex containers settle
                        new Handler(Looper.getMainLooper()).postDelayed(() -> {
                            try {
                                view.measure(
                                    View.MeasureSpec.makeMeasureSpec(renderWidthPx, View.MeasureSpec.EXACTLY),
                                    View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED)
                                );
                                int measuredH = view.getMeasuredHeight();
                                int contentH = (int) Math.ceil(view.getContentHeight() * view.getScale());
                                int totalHeightPx = Math.max(Math.max(measuredH, contentH), 600);
                                // Cap to PDF spec limit (~200in = 14400pt -> 19200px @ 96dpi)
                                totalHeightPx = Math.min(totalHeightPx, 18000);

                                view.layout(0, 0, renderWidthPx, totalHeightPx);

                                float scale = pdfWidthPt / (float) renderWidthPx;
                                int pdfHeightPt = Math.max(400, Math.round(totalHeightPx * scale));

                                PdfDocument doc = new PdfDocument();
                                PdfDocument.PageInfo pageInfo =
                                    new PdfDocument.PageInfo.Builder(pdfWidthPt, pdfHeightPt, 1).create();
                                PdfDocument.Page page = doc.startPage(pageInfo);
                                Canvas canvas = page.getCanvas();
                                canvas.scale(scale, scale);
                                view.draw(canvas);
                                doc.finishPage(page);

                                File pdfDir = new File(getContext().getCacheDir(), "pdfs");
                                if (!pdfDir.exists()) pdfDir.mkdirs();
                                String safeName = jobName
                                    .toLowerCase()
                                    .replaceAll("[^a-z0-9]+", "-")
                                    .replaceAll("^-+|-+$", "");
                                if (safeName.isEmpty()) safeName = "recipe";
                                File pdfFile = new File(pdfDir, safeName + "-continuous.pdf");

                                try (FileOutputStream fos = new FileOutputStream(pdfFile)) {
                                    doc.writeTo(fos);
                                }
                                doc.close();

                                Uri uri = FileProvider.getUriForFile(
                                    getContext(),
                                    getContext().getPackageName() + ".fileprovider",
                                    pdfFile
                                );
                                Intent shareIntent = new Intent(Intent.ACTION_SEND);
                                shareIntent.setType("application/pdf");
                                shareIntent.putExtra(Intent.EXTRA_STREAM, uri);
                                shareIntent.putExtra(Intent.EXTRA_SUBJECT, jobName);
                                shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                                getActivity().startActivity(Intent.createChooser(shareIntent, "Save or Share Continuous PDF"));

                                activePrintWebView = null;
                                call.resolve();
                            } catch (Exception e) {
                                activePrintWebView = null;
                                call.reject("Continuous PDF export failed: " + e.getMessage());
                            }
                        }, 300);
                    }
                });

                activePrintWebView = webView;
                webView.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null);
            } catch (Exception e) {
                activePrintWebView = null;
                call.reject("Could not create continuous PDF: " + e.getMessage());
            }
        });
    }

    private WebView createOffscreenWebView() {
        WebView webView = new WebView(getContext());
        webView.getSettings().setJavaScriptEnabled(false);
        webView.getSettings().setAllowFileAccess(false);
        webView.getSettings().setAllowContentAccess(false);
        return webView;
    }
}
