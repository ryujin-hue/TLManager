package com.tlmanager.app;

import android.content.Context;
import android.content.pm.PackageInfo;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;

/**
 * Checks GitHub Releases for a newer APK and downloads it.
 * Only HTTPS requests to the GitHub API and release asset hosts are made.
 */
public final class UpdateManager {

    private static final String API_URL = "https://api.github.com/repos/%s/releases/latest";
    private static final int CONNECT_TIMEOUT_MS = 20_000;
    private static final int READ_TIMEOUT_MS = 30_000;
    private static final int MAX_JSON_BYTES = 1024 * 1024;
    private static final long MAX_APK_BYTES = 150L * 1024 * 1024;

    public static final class ReleaseInfo {
        public final String version;
        public final String notes;
        public final String downloadUrl;
        public final String digest;
        public final String releaseUrl;

        ReleaseInfo(String version, String notes, String downloadUrl, String digest, String releaseUrl) {
            this.version = version;
            this.notes = notes;
            this.downloadUrl = downloadUrl;
            this.digest = digest;
            this.releaseUrl = releaseUrl;
        }
    }

    public interface ProgressCallback {
        void onProgress(int percent);
    }

    private UpdateManager() {}

    public static String currentVersion(Context context) {
        try {
            PackageInfo info = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            return info.versionName == null ? "0.0.0" : info.versionName;
        } catch (Exception e) {
            return "0.0.0";
        }
    }

    /** Returns a positive number when {@code left} is newer than {@code right}. */
    public static int compareVersions(String left, String right) {
        int[] a = parseVersion(left);
        int[] b = parseVersion(right);
        for (int i = 0; i < 3; i++) {
            if (a[i] != b[i]) return a[i] > b[i] ? 1 : -1;
        }
        return 0;
    }

    private static int[] parseVersion(String value) {
        String cleaned = value == null ? "" : value.trim();
        if (cleaned.startsWith("v") || cleaned.startsWith("V")) cleaned = cleaned.substring(1);
        int cut = cleaned.indexOf('-');
        if (cut >= 0) cleaned = cleaned.substring(0, cut);
        String[] parts = cleaned.split("\\.");
        int[] result = new int[3];
        for (int i = 0; i < 3 && i < parts.length; i++) {
            try {
                result[i] = Integer.parseInt(parts[i].replaceAll("[^0-9]", ""));
            } catch (NumberFormatException e) {
                result[i] = 0;
            }
        }
        return result;
    }

    static ReleaseInfo fetchLatest(Context context) throws IOException {
        String repo = BuildConfig.UPDATE_REPO;
        if (repo == null || !repo.contains("/")) {
            throw new IOException("Update repository is not configured in this build.");
        }
        URL url = new URL(String.format(Locale.US, API_URL, repo));
        HttpURLConnection connection = (HttpURLConnection) url.openConnection();
        connection.setConnectTimeout(CONNECT_TIMEOUT_MS);
        connection.setReadTimeout(READ_TIMEOUT_MS);
        connection.setRequestProperty("Accept", "application/vnd.github+json");
        connection.setRequestProperty("User-Agent", "TLManager-Android/" + currentVersion(context));
        connection.setInstanceFollowRedirects(true);
        try {
            int code = connection.getResponseCode();
            if (code != 200) {
                throw new IOException("GitHub returned HTTP " + code + " while checking for updates.");
            }
            String body = readText(connection.getInputStream(), MAX_JSON_BYTES);
            JSONObject root = new JSONObject(body);
            String tag = root.optString("tag_name", "").trim();
            if (tag.isEmpty()) throw new IOException("The latest release has no version tag.");
            String version = tag.startsWith("v") || tag.startsWith("V") ? tag.substring(1) : tag;
            String notes = root.optString("body", "");
            String releaseUrl = root.optString("html_url", "");
            JSONArray assets = root.optJSONArray("assets");
            String downloadUrl = null;
            String digest = "";
            String fileName = "";
            if (assets != null) {
                for (int i = 0; i < assets.length(); i++) {
                    JSONObject asset = assets.optJSONObject(i);
                    if (asset == null) continue;
                    String name = asset.optString("name", "");
                    String candidate = asset.optString("browser_download_url", "");
                    if (!name.toLowerCase(Locale.ROOT).endsWith(".apk") || candidate.isEmpty()) continue;
                    if (downloadUrl == null || name.startsWith("tlmanager-android")) {
                        downloadUrl = candidate;
                        digest = asset.optString("digest", "");
                        fileName = name;
                    }
                }
            }
            if (downloadUrl == null) {
                throw new IOException("The latest release does not contain an APK (" + fileName + ").");
            }
            if (!downloadUrl.startsWith("https://")) {
                throw new IOException("The release asset URL is not HTTPS.");
            }
            if (parseSha256Digest(digest) == null) {
                // Fall back to the published .sha256 asset next to the APK.
                String published = fetchPublishedChecksum(downloadUrl + ".sha256");
                if (published != null) digest = published;
            }
            return new ReleaseInfo(version, notes, downloadUrl, digest, releaseUrl);
        } catch (org.json.JSONException e) {
            throw new IOException("The release information could not be read.");
        } finally {
            connection.disconnect();
        }
    }

    static void download(String urlString, File destination, ProgressCallback callback) throws IOException {
        URL url = new URL(urlString);
        HttpURLConnection connection = (HttpURLConnection) url.openConnection();
        connection.setConnectTimeout(CONNECT_TIMEOUT_MS);
        connection.setReadTimeout(READ_TIMEOUT_MS);
        connection.setRequestProperty("User-Agent", "TLManager-Android/" + "download");
        connection.setInstanceFollowRedirects(true);
        try {
            int code = connection.getResponseCode();
            if (code != 200) {
                throw new IOException("Download failed with HTTP " + code + ".");
            }
            long total = connection.getContentLengthLong();
            if (total > MAX_APK_BYTES) {
                throw new IOException("The update file is larger than the allowed limit.");
            }
            File parent = destination.getParentFile();
            if (parent != null && !parent.exists() && !parent.mkdirs()) {
                throw new IOException("Could not create the download directory.");
            }
            File temp = new File(destination.getAbsolutePath() + ".part");
            long read = 0;
            try (InputStream input = connection.getInputStream();
                 FileOutputStream output = new FileOutputStream(temp)) {
                byte[] buffer = new byte[16_384];
                int count;
                while ((count = input.read(buffer)) > 0) {
                    read += count;
                    if (read > MAX_APK_BYTES) {
                        throw new IOException("The update file is larger than the allowed limit.");
                    }
                    output.write(buffer, 0, count);
                    if (total > 0 && callback != null) {
                        callback.onProgress((int) Math.min(100, (read * 100L) / total));
                    }
                }
            }
            if (total > 0 && read != total) {
                //noinspection ResultOfMethodCallIgnored
                temp.delete();
                throw new IOException("The download was incomplete. Try again.");
            }
            if (destination.exists()) {
                //noinspection ResultOfMethodCallIgnored
                destination.delete();
            }
            if (!temp.renameTo(destination)) {
                //noinspection ResultOfMethodCallIgnored
                temp.delete();
                throw new IOException("Could not save the downloaded update.");
            }
        } finally {
            connection.disconnect();
        }
        if (callback != null) callback.onProgress(100);
    }

    /**
     * Extracts a SHA-256 value from either GitHub's "sha256:<hex>" asset digest
     * or the contents of a published .sha256 file. Returns null when invalid.
     */
    static String parseSha256Digest(String value) {
        if (value == null) return null;
        String cleaned = value.trim().toLowerCase(Locale.ROOT);
        if (cleaned.startsWith("sha256:")) cleaned = cleaned.substring("sha256:".length()).trim();
        int space = cleaned.indexOf(' ');
        if (space >= 0) cleaned = cleaned.substring(0, space);
        if (!cleaned.matches("[0-9a-f]{64}")) return null;
        return "sha256:" + cleaned;
    }

    private static String fetchPublishedChecksum(String checksumUrl) {
        if (checksumUrl == null || !checksumUrl.startsWith("https://")) return null;
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(checksumUrl).openConnection();
            connection.setConnectTimeout(CONNECT_TIMEOUT_MS);
            connection.setReadTimeout(READ_TIMEOUT_MS);
            connection.setRequestProperty("Accept", "text/plain");
            connection.setRequestProperty("User-Agent", "TLManager-Android/" + "update");
            connection.setInstanceFollowRedirects(true);
            if (connection.getResponseCode() != 200) return null;
            String body = readText(connection.getInputStream(), 256);
            String digest = parseSha256Digest(body);
            if (digest == null) return null;
            String hexOnly = digest.substring("sha256:".length());
            if (!body.toLowerCase(Locale.ROOT).contains(hexOnly)) return null;
            return digest;
        } catch (IOException e) {
            return null;
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    /** Requires a published SHA-256 digest; a missing or invalid digest fails verification. */
    static boolean verifyDigest(File file, String digest) throws IOException {
        String expected = parseSha256Digest(digest);
        if (expected == null) return false;
        String actual = sha256(file);
        return constantTimeEquals(expected.substring("sha256:".length()), actual);
    }

    private static String sha256(File file) throws IOException {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            try (FileInputStream input = new FileInputStream(file)) {
                byte[] buffer = new byte[16_384];
                int count;
                while ((count = input.read(buffer)) > 0) {
                    digest.update(buffer, 0, count);
                }
            }
            byte[] bytes = digest.digest();
            StringBuilder builder = new StringBuilder(bytes.length * 2);
            for (byte value : bytes) {
                builder.append(String.format(Locale.ROOT, "%02x", value & 0xff));
            }
            return builder.toString();
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IOException("SHA-256 is not available on this device.");
        }
    }

    private static boolean constantTimeEquals(String a, String b) {
        if (a.length() != b.length()) return false;
        int diff = 0;
        for (int i = 0; i < a.length(); i++) {
            diff |= a.charAt(i) ^ b.charAt(i);
        }
        return diff == 0;
    }

    private static String readText(InputStream input, int maxBytes) throws IOException {
        try (InputStream stream = input) {
            byte[] buffer = new byte[4096];
            java.io.ByteArrayOutputStream output = new java.io.ByteArrayOutputStream();
            int count;
            while ((count = stream.read(buffer)) > 0) {
                if (output.size() + count > maxBytes) throw new IOException("Response is too large.");
                output.write(buffer, 0, count);
            }
            return new String(output.toByteArray(), StandardCharsets.UTF_8);
        }
    }
}
