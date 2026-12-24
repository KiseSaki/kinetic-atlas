package expo.modules.lijimedia

import android.content.Context
import android.graphics.BitmapFactory
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.DataInputStream
import java.io.File
import java.net.URI
import java.security.MessageDigest

private const val MAX_MEDIA_BYTES = 12 * 1024 * 1024
private const val CACHE_DIRECTORY = "liji-personal-media-v1"
private val cacheBlobName = Regex("blob-[a-f0-9]{64}-[a-f0-9]{64}\\.(jpg|gif)")

class LijiMediaModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("LijiMedia")

    AsyncFunction("isWifi") {
      val context = appContext.reactContext
      context != null && hasUnmeteredWifi(context)
    }

    AsyncFunction("verifyImage") Coroutine { uri: String, mime: String, expectedBytes: Int ->
      withContext(Dispatchers.IO) {
        runCatching { verifyImage(appContext.persistentFilesDirectory, uri, mime, expectedBytes) }.getOrNull()
      }
    }
  }
}

private fun hasUnmeteredWifi(context: Context): Boolean = try {
  val manager = context.getSystemService(ConnectivityManager::class.java)
  val capabilities = manager?.let { service -> service.activeNetwork?.let(service::getNetworkCapabilities) }
  capabilities != null && capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) &&
    capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)
} catch (_: SecurityException) {
  false
}

private fun verifyImage(filesDirectory: File, uri: String, mime: String, expectedBytes: Int): Map<String, String>? {
  if (expectedBytes !in 16..MAX_MEDIA_BYTES) return null
  val extension = when (mime) {
    "image/jpeg" -> "jpg"
    "image/gif" -> "gif"
    else -> return null
  }
  val directory = File(filesDirectory, CACHE_DIRECTORY).absoluteFile
  val file = File(URI(uri)).absoluteFile
  if (file.parentFile != directory || !file.isFile) return null
  val canonicalFile = file.canonicalFile
  if (canonicalFile.parentFile != File(filesDirectory.canonicalFile, CACHE_DIRECTORY) || canonicalFile.name != file.name) return null
  if (file.name != "pending.bin" && (!cacheBlobName.matches(file.name) || file.extension != extension)) return null
  if (file.length() != expectedBytes.toLong()) return null

  val bytes = ByteArray(expectedBytes)
  DataInputStream(file.inputStream().buffered()).use { input ->
    input.readFully(bytes)
    if (input.read() != -1) return null
  }
  if (!matchesMediaSignature(bytes, extension)) return null
  val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
  BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
  if (bounds.outMimeType != mime || bounds.outWidth !in 1..4096 || bounds.outHeight !in 1..4096) return null
  if (bounds.outWidth.toLong() * bounds.outHeight > 16_000_000) return null

  // 缩样试解码限制峰值内存，保留原文件并对同一份字节计算摘要。
  var sample = 1
  while (maxOf(bounds.outWidth, bounds.outHeight) / sample > 512) sample *= 2
  val options = BitmapFactory.Options().apply { inSampleSize = sample }
  val bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options) ?: return null
  bitmap.recycle()
  return mapOf("md5" to digestHex(bytes, "MD5"), "sha256" to digestHex(bytes, "SHA-256"))
}

private fun matchesMediaSignature(bytes: ByteArray, extension: String): Boolean {
  if (extension == "jpg") {
    return bytes[0] == 0xff.toByte() && bytes[1] == 0xd8.toByte() && bytes[2] == 0xff.toByte() &&
      bytes[bytes.lastIndex - 1] == 0xff.toByte() && bytes.last() == 0xd9.toByte()
  }
  val header = String(bytes, 0, 6, Charsets.US_ASCII)
  return (header == "GIF87a" || header == "GIF89a") && bytes.last() == 0x3b.toByte()
}

private fun digestHex(bytes: ByteArray, algorithm: String): String =
  MessageDigest.getInstance(algorithm).digest(bytes).joinToString("") { "%02x".format(it) }
