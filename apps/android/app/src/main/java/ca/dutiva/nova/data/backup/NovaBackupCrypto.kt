package ca.dutiva.nova.data.backup

import android.util.Base64
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec

/**
 * Nova's passphrase backup envelope, compatible with the web client's
 * `nova-enc-v1`/`nova-enc-v2` PBKDF2-HMAC-SHA256 + AES-256-GCM text format.
 */
internal object NovaBackupCrypto {
    private const val PREFIX_V1 = "nova-enc-v1"
    private const val PREFIX_V2 = "nova-enc-v2"
    private const val ITERATIONS_V1 = 120_000
    private const val ITERATIONS_V2 = 600_000
    private const val MIN_ITERATIONS = 100_000
    private const val MAX_ITERATIONS = 2_000_000
    private const val SALT_BYTES = 16
    private const val IV_BYTES = 12
    private const val TAG_BITS = 128

    fun isEncryptedBackup(text: String): Boolean =
        text.startsWith("$PREFIX_V1.") || text.startsWith("$PREFIX_V2.")

    fun encrypt(plaintext: String, passphrase: CharArray): String {
        require(passphrase.size >= 12) { "Backup passphrase must contain at least 12 characters." }
        val salt = ByteArray(SALT_BYTES).also(SecureRandom()::nextBytes)
        val iv = ByteArray(IV_BYTES).also(SecureRandom()::nextBytes)
        val key = deriveKey(passphrase, salt, ITERATIONS_V2)
        try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, key, GCMParameterSpec(TAG_BITS, iv))
            val encrypted = cipher.doFinal(plaintext.toByteArray(Charsets.UTF_8))
            return listOf(
                PREFIX_V2,
                ITERATIONS_V2.toString(),
                encode(salt),
                encode(iv),
                encode(encrypted),
            ).joinToString(".")
        } finally {
            key.encoded?.fill(0)
        }
    }

    /** Returns null when the passphrase is wrong, the payload is corrupt, or the format is unsupported. */
    fun decrypt(payload: String, passphrase: CharArray): String? {
        return runCatching {
            val parts = payload.trim().split('.')
            val iterations: Int
            val saltPart: String
            val ivPart: String
            val dataPart: String
            when {
                parts.size == 4 && parts[0] == PREFIX_V1 -> {
                    iterations = ITERATIONS_V1
                    saltPart = parts[1]
                    ivPart = parts[2]
                    dataPart = parts[3]
                }
                parts.size == 5 && parts[0] == PREFIX_V2 -> {
                    iterations = parts[1].toInt()
                    require(iterations in MIN_ITERATIONS..MAX_ITERATIONS)
                    saltPart = parts[2]
                    ivPart = parts[3]
                    dataPart = parts[4]
                }
                else -> return null
            }
            val salt = decode(saltPart)
            val iv = decode(ivPart)
            val data = decode(dataPart)
            require(salt.size == SALT_BYTES && iv.size == IV_BYTES && data.isNotEmpty())
            val key = deriveKey(passphrase, salt, iterations)
            try {
                val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(TAG_BITS, iv))
                String(cipher.doFinal(data), Charsets.UTF_8)
            } finally {
                key.encoded?.fill(0)
            }
        }.getOrNull()
    }

    private fun deriveKey(passphrase: CharArray, salt: ByteArray, iterations: Int): SecretKeySpec {
        val spec = PBEKeySpec(passphrase, salt, iterations, 256)
        try {
            val secret = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
            return SecretKeySpec(secret, "AES")
        } finally {
            spec.clearPassword()
        }
    }

    private fun encode(bytes: ByteArray): String = Base64.encodeToString(bytes, Base64.NO_WRAP)

    private fun decode(value: String): ByteArray = Base64.decode(value, Base64.NO_WRAP)
}
