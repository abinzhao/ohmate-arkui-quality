package io.quallens.service

import com.google.gson.JsonObject
import java.nio.CharBuffer
import java.security.KeyFactory
import java.security.SecureRandom
import java.security.spec.MGF1ParameterSpec
import java.security.spec.X509EncodedKeySpec
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.OAEPParameterSpec
import javax.crypto.spec.PSource
import javax.crypto.spec.SecretKeySpec

/** 只向当前 Core 连接提交一次性密文。明文不进入 JSON 或持久化设置。 */
internal object ModelSecretEnvelope {
    fun seal(challenge: JsonObject, secret: CharArray): JsonObject {
        val random = SecureRandom()
        val key = ByteArray(32).also(random::nextBytes)
        val nonce = ByteArray(12).also(random::nextBytes)
        val encoded = Charsets.UTF_8.encode(CharBuffer.wrap(secret))
        val plain = ByteArray(encoded.remaining()).also { encoded.get(it) }
        val base64 = Base64.getEncoder()
        try {
            val publicKey = KeyFactory.getInstance("RSA").generatePublic(
                X509EncodedKeySpec(Base64.getDecoder().decode(challenge.get("publicKey").asString)))
            val rsa = Cipher.getInstance("RSA/ECB/OAEPPadding").apply {
                init(Cipher.ENCRYPT_MODE, publicKey, OAEPParameterSpec("SHA-256", "MGF1",
                    MGF1ParameterSpec.SHA256, PSource.PSpecified.DEFAULT))
            }
            val aes = Cipher.getInstance("AES/GCM/NoPadding").apply {
                init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
                updateAAD(challenge.get("aad").asString.toByteArray(Charsets.UTF_8))
            }
            val sealed = aes.doFinal(plain)
            return JsonObject().apply {
                addProperty("token", challenge.get("token").asString)
                addProperty("key", base64.encodeToString(rsa.doFinal(key)))
                addProperty("nonce", base64.encodeToString(nonce))
                addProperty("data", base64.encodeToString(sealed.copyOfRange(0, sealed.size - 16)))
                addProperty("tag", base64.encodeToString(sealed.copyOfRange(sealed.size - 16, sealed.size)))
            }
        } finally {
            plain.fill(0); key.fill(0)
            if (encoded.hasArray()) encoded.array().fill(0)
        }
    }
}
