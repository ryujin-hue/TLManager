package com.tlmanager.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;

import android.net.Uri;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.Message;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import androidx.core.content.FileProvider;

import java.io.File;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends Activity {

    private static final String PREFS = "tlmanager";
    private static final String KEY_LAST_CHECK = "last_update_check";
    private static final String KEY_PENDING_APK = "pending_apk";
    private static final long CHECK_INTERVAL_MS = 6L * 60 * 60 * 1000;
    private static final String PLACEHOLDER_HOST_SUFFIX = ".example.com";

    private WebView webView;
    private ProgressBar progressBar;
    private View errorView;
    private TextView errorMessage;
    private Button updateButton;
    private ExecutorService executor;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private String appHost;
    private boolean updateCheckRunning = false;
    private AlertDialog downloadDialog;
    private Runnable autoCheckRunnable;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        webView = findViewById(R.id.webView);
        progressBar = findViewById(R.id.progressBar);
        errorView = findViewById(R.id.errorView);
        errorMessage = findViewById(R.id.errorMessage);
        updateButton = findViewById(R.id.updateButton);
        Button retryButton = findViewById(R.id.retryButton);

        executor = Executors.newSingleThreadExecutor();

        updateButton.setOnClickListener(v -> checkForUpdate(true));
        retryButton.setOnClickListener(v -> {
            if (appHost == null) return;
            hideError();
            webView.reload();
        });

        Uri appUri = Uri.parse(BuildConfig.APP_URL);
        appHost = appUri.getHost();
        if (appHost == null || appHost.isEmpty() || appHost.endsWith(PLACEHOLDER_HOST_SUFFIX)
                || !"https".equals(appUri.getScheme())) {
            updateButton.setEnabled(false);
            showError("This app build has no server URL. Build the APK with TLMANAGER_APP_URL set to your HTTPS TLManager URL.");
            return;
        }

        configureWebView();

        if (savedInstanceState == null) {
            webView.loadUrl(BuildConfig.APP_URL);
        } else {
            webView.restoreState(savedInstanceState);
        }

        maybeAutoCheck();
    }

    private void configureWebView() {
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSafeBrowsingEnabled(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setUserAgentString(settings.getUserAgentString() + " TLManagerAndroid/" + UpdateManager.currentVersion(this));
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, false);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                progressBar.setVisibility(View.VISIBLE);
                progressBar.setProgress(0);
                hideError();
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                progressBar.setVisibility(View.GONE);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri == null) return true;
                String scheme = uri.getScheme();
                if ("https".equals(scheme) && appHost.equalsIgnoreCase(uri.getHost())) {
                    return false;
                }
                if ("https".equals(scheme) || "http".equals(scheme) || "mailto".equals(scheme) || "tel".equals(scheme)) {
                    openExternally(uri);
                    return true;
                }
                return true;
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) {
                    progressBar.setVisibility(View.GONE);
                    showError("Could not load TLManager. Check your internet connection and try again.");
                }
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request, android.webkit.WebResourceResponse errorResponse) {
                if (request.isForMainFrame() && errorResponse.getStatusCode() >= 500) {
                    progressBar.setVisibility(View.GONE);
                    showError("The TLManager server returned an error (" + errorResponse.getStatusCode() + "). Try again shortly.");
                }
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                progressBar.setProgress(newProgress);
            }

            @Override
            public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message resultMsg) {
                // Open target=_blank links in the system browser instead of a popup WebView.
                WebView probe = new WebView(MainActivity.this);
                probe.setWebViewClient(new WebViewClient() {
                    @Override
                    public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) {
                        Uri uri = request.getUrl();
                        if (uri != null) openExternally(uri);
                        probe.destroy();
                        return true;
                    }
                });
                WebView.WebViewTransport transport = (WebView.WebViewTransport) resultMsg.obj;
                transport.setWebView(probe);
                resultMsg.sendToTarget();
                return true;
            }
        });
    }

    private void openExternally(Uri uri) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri));
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, "No app can open this link.", Toast.LENGTH_SHORT).show();
        }
    }

    private void showError(String message) {
        progressBar.setVisibility(View.GONE);
        errorMessage.setText(message);
        errorView.setVisibility(View.VISIBLE);
    }

    private void hideError() {
        errorView.setVisibility(View.GONE);
    }

    private void maybeAutoCheck() {
        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        long last = prefs.getLong(KEY_LAST_CHECK, 0L);
        if (System.currentTimeMillis() - last >= CHECK_INTERVAL_MS) {
            autoCheckRunnable = () -> checkForUpdate(false);
            mainHandler.postDelayed(autoCheckRunnable, 1500);
        }
    }

    private void resetUpdateButton() {
        updateButton.setEnabled(true);
        updateButton.setText(R.string.check_update);
        updateCheckRunning = false;
    }

    private void checkForUpdate(boolean manual) {
        if (updateCheckRunning) return;
        updateCheckRunning = true;
        updateButton.setEnabled(false);
        updateButton.setText("Checking…");

        executor.execute(() -> {
            try {
                UpdateManager.ReleaseInfo info = UpdateManager.fetchLatest(MainActivity.this);
                String current = UpdateManager.currentVersion(MainActivity.this);
                boolean newer = UpdateManager.compareVersions(info.version, current) > 0;
                mainHandler.post(() -> {
                    resetUpdateButton();
                    getSharedPreferences(PREFS, MODE_PRIVATE).edit()
                            .putLong(KEY_LAST_CHECK, System.currentTimeMillis()).apply();
                    if (newer) {
                        showUpdateDialog(info);
                    } else if (manual) {
                        new AlertDialog.Builder(MainActivity.this)
                                .setTitle("No update available")
                                .setMessage("You are using the latest version (" + current + ").")
                                .setPositiveButton("OK", null)
                                .show();
                    }
                });
            } catch (Exception e) {
                mainHandler.post(() -> {
                    resetUpdateButton();
                    if (manual) {
                        String message = e.getMessage() == null ? "Unable to check for updates." : e.getMessage();
                        new AlertDialog.Builder(MainActivity.this)
                                .setTitle("Update check failed")
                                .setMessage(message)
                                .setPositiveButton("OK", null)
                                .show();
                    }
                });
            }
        });
    }

    private void showUpdateDialog(UpdateManager.ReleaseInfo info) {
        String notes = info.notes == null ? "" : info.notes.trim();
        if (notes.length() > 1200) notes = notes.substring(0, 1200) + "…";
        String message = "Version " + info.version + " is available (installed: "
                + UpdateManager.currentVersion(this) + ").";
        if (!notes.isEmpty()) message += "\n\n" + notes;

        new AlertDialog.Builder(this)
                .setTitle("Update available")
                .setMessage(message)
                .setNegativeButton("Later", null)
                .setPositiveButton("Download and install", (dialog, which) -> startDownload(info))
                .show();
    }

    private void startDownload(UpdateManager.ReleaseInfo info) {
        File dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        if (dir == null) {
            Toast.makeText(this, "Storage is not available.", Toast.LENGTH_LONG).show();
            return;
        }
        final File target = new File(dir, "tlmanager-android-" + info.version + ".apk");

        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        int padding = Math.round(24 * getResources().getDisplayMetrics().density);
        layout.setPadding(padding, padding, padding, padding);
        TextView status = new TextView(this);
        status.setText("Downloading update…");
        ProgressBar bar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        bar.setMax(100);
        bar.setProgress(0);
        layout.addView(status);
        layout.addView(bar, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        downloadDialog = new AlertDialog.Builder(this)
                .setTitle("Updating TLManager")
                .setView(layout)
                .setCancelable(false)
                .show();

        executor.execute(() -> {
            try {
                UpdateManager.download(info.downloadUrl, target, percent ->
                        mainHandler.post(() -> {
                            bar.setProgress(percent);
                            status.setText(percent >= 100 ? "Verifying…" : "Downloading update… " + percent + "%");
                        }));
                if (!UpdateManager.verifyDigest(target, info.digest)) {
                    //noinspection ResultOfMethodCallIgnored
                    target.delete();
                    throw new java.io.IOException(info.digest == null || info.digest.isEmpty()
                            ? "This release has no SHA-256 checksum, so the update was not installed."
                            : "The downloaded update failed its SHA-256 integrity check.");
                }
                mainHandler.post(() -> {
                    dismissDownloadDialog();
                    installApk(target);
                });
            } catch (Exception e) {
                mainHandler.post(() -> {
                    dismissDownloadDialog();
                    String message = e.getMessage() == null ? "The update could not be downloaded." : e.getMessage();
                    new AlertDialog.Builder(MainActivity.this)
                            .setTitle("Update failed")
                            .setMessage(message)
                            .setPositiveButton("OK", null)
                            .show();
                });
            }
        });
    }

    private void dismissDownloadDialog() {
        if (downloadDialog != null) {
            downloadDialog.dismiss();
            downloadDialog = null;
        }
    }

    private void installApk(File apk) {
        if (!apk.exists()) return;
        if (!getPackageManager().canRequestPackageInstalls()) {
            getSharedPreferences(PREFS, MODE_PRIVATE).edit()
                    .putString(KEY_PENDING_APK, apk.getAbsolutePath()).apply();
            Toast.makeText(this, "Allow installs from TLManager, then return to finish the update.", Toast.LENGTH_LONG).show();
            try {
                Intent settings = new Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getPackageName()));
                startActivity(settings);
            } catch (ActivityNotFoundException e) {
                Toast.makeText(this, "Open system settings and allow installs from TLManager.", Toast.LENGTH_LONG).show();
            }
            return;
        }
        try {
            Uri uri = FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", apk);
            Intent install = new Intent(Intent.ACTION_VIEW);
            install.setDataAndType(uri, "application/vnd.android.package-archive");
            install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(install);
            getSharedPreferences(PREFS, MODE_PRIVATE).edit().remove(KEY_PENDING_APK).apply();
        } catch (Exception e) {
            Toast.makeText(this, "Could not open the installer. Check the downloaded file and try again.", Toast.LENGTH_LONG).show();
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView == null || appHost == null) return;
        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        String pending = prefs.getString(KEY_PENDING_APK, null);
        if (pending != null && getPackageManager().canRequestPackageInstalls()) {
            File apk = new File(pending);
            prefs.edit().remove(KEY_PENDING_APK).apply();
            if (apk.exists()) installApk(apk);
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (webView != null && appHost != null) webView.saveState(outState);
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        if (autoCheckRunnable != null) mainHandler.removeCallbacks(autoCheckRunnable);
        dismissDownloadDialog();
        if (executor != null) executor.shutdownNow();
        if (webView != null) {
            webView.stopLoading();
            webView.destroy();
        }
    }
}
