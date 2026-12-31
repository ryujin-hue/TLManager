package com.tlmanager.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

public class UpdateManagerTest {

    @Test
    public void comparesSemanticVersions() {
        assertTrue(UpdateManager.compareVersions("0.2.0", "0.1.0") > 0);
        assertTrue(UpdateManager.compareVersions("0.10.0", "0.9.9") > 0);
        assertTrue(UpdateManager.compareVersions("1.0.0", "0.99.99") > 0);
        assertTrue(UpdateManager.compareVersions("0.1.0", "0.2.0") < 0);
        assertEquals(0, UpdateManager.compareVersions("1.2.3", "1.2.3"));
        assertEquals(0, UpdateManager.compareVersions("v1.2.3", "1.2.3"));
        assertEquals(0, UpdateManager.compareVersions("1.2.3-beta.1", "1.2.3"));
    }

    @Test
    public void parsesSha256Digests() {
        String hex = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
        assertEquals("sha256:" + hex, UpdateManager.parseSha256Digest("sha256:" + hex));
        assertEquals("sha256:" + hex, UpdateManager.parseSha256Digest(hex.toUpperCase() + "  tlmanager-android-v1.apk\n"));
        assertNull(UpdateManager.parseSha256Digest(null));
        assertNull(UpdateManager.parseSha256Digest(""));
        assertNull(UpdateManager.parseSha256Digest("sha256:not-a-digest"));
        assertNull(UpdateManager.parseSha256Digest(hex.substring(1)));
    }

    @Test
    public void verifiesOrRejectsChecksum() throws Exception {
        File file = Files.createTempFile("tlmanager-checksum", ".apk").toFile();
        try {
            Files.write(file.toPath(), "abc".getBytes(StandardCharsets.UTF_8));
            String hex = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
            assertTrue(UpdateManager.verifyDigest(file, "sha256:" + hex));
            assertTrue(UpdateManager.verifyDigest(file, hex));
            assertFalse(UpdateManager.verifyDigest(file, "sha256:" + "0".repeat(64)));
            assertFalse(UpdateManager.verifyDigest(file, ""));
            assertFalse(UpdateManager.verifyDigest(file, null));
        } finally {
            //noinspection ResultOfMethodCallIgnored
            file.delete();
        }
    }
}
