package ca.dutiva.nova.data.backup

import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class NovaBackupCryptoTest {
    @Test
    fun decryptsWebCryptoV2BackupEnvelope() {
        // Generated with the web client's PBKDF2-HMAC-SHA256/AES-256-GCM parameters.
        val payload = "nova-enc-v2.600000.ABEiM0RVZneImaq7zN3u/w==.AQIDBAUGBwgJCgsM.wxaRIbqrm57rGWzM4cWE+5HNIKehupQSWPqiodKZDNcJemhEM7XwabJ+ffWzpSKG"

        val plaintext = NovaBackupCrypto.decrypt(payload, "correct horse battery staple".toCharArray())

        assertEquals("{\"interop\":true,\"text\":\"héllo\"}", plaintext)
    }

    @Test
    fun decryptsWebCryptoV2BackupEnvelopeWithUtf8Passphrase() {
        val payload = "nova-enc-v2.600000.ABEiM0RVZneImaq7zN3u/w==.AQIDBAUGBwgJCgsM.+saS/suoXRRmkoVKCMI6z/TXjdu3BUt9ylhpVRMJlF0="

        val plaintext = NovaBackupCrypto.decrypt(payload, "päss phrase correct".toCharArray())

        assertEquals("{\"interop\":true}", plaintext)
    }
}
