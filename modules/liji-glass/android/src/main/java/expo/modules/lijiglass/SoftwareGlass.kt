package expo.modules.lijiglass

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

internal class SoftwareGlass {
  private val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
  private var buffer: Bitmap? = null
  private var bufferCanvas: Canvas? = null
  private var pixels = IntArray(0)
  private var temporary = IntArray(0)
  private var vertices = FloatArray(0)
  private var capturedGeneration = Long.MIN_VALUE

  fun draw(
    canvas: Canvas,
    page: LijiGlassSourceView,
    mapping: Matrix,
    width: Int,
    height: Int,
    generation: Long,
    density: Float,
    lens: GlassLens
  ) {
    val padding = GLASS_PADDING_DP * density
    val regionWidth = width + 2 * padding
    val regionHeight = height + 2 * padding
    val scale = min(0.85f / density, min(460f / regionWidth, 128f / regionHeight))
    val pixelWidth = ceil(regionWidth * scale).toInt()
    val pixelHeight = ceil(regionHeight * scale).toInt()
    val previous = buffer
    val bitmap = if (previous != null && previous.width == pixelWidth && previous.height == pixelHeight) {
      previous
    } else {
      Bitmap.createBitmap(pixelWidth, pixelHeight, Bitmap.Config.ARGB_8888).also {
        buffer = it
        bufferCanvas = Canvas(it)
        pixels = IntArray(pixelWidth * pixelHeight)
        temporary = IntArray(pixels.size)
        capturedGeneration = Long.MIN_VALUE
      }
    }

    if (capturedGeneration != generation) {
      val capture = checkNotNull(bufferCanvas)
      bitmap.eraseColor(Color.TRANSPARENT)
      val saved = capture.save()
      try {
        capture.scale(pixelWidth / regionWidth, pixelHeight / regionHeight)
        capture.translate(padding, padding)
        capture.concat(mapping)
        page.draw(capture)
      } catch (_: IllegalArgumentException) {
        // 只可硬件绘制的图片可能出现在旧系统，结算这帧前先放弃未完成的局部样本。
        capturedGeneration = Long.MIN_VALUE
        return
      } finally {
        capture.restoreToCount(saved)
      }
      bitmap.getPixels(pixels, 0, pixelWidth, 0, 0, pixelWidth, pixelHeight)
      val radius = (5.2f * density * scale).roundToInt().coerceAtLeast(1)
      repeat(2) {
        boxBlur(pixels, temporary, pixelWidth, pixelHeight, 1, pixelWidth, radius)
        boxBlur(temporary, pixels, pixelHeight, pixelWidth, pixelWidth, 1, radius)
      }
      bitmap.setPixels(pixels, 0, pixelWidth, 0, 0, pixelWidth, pixelHeight)
      capturedGeneration = generation
    }

    val columns = ceil(regionWidth / (4 * density)).toInt().coerceIn(1, 128)
    val rows = ceil(regionHeight / (4 * density)).toInt().coerceIn(1, 48)
    val vertexCount = (columns + 1) * (rows + 1) * 2
    if (vertices.size < vertexCount) vertices = FloatArray(vertexCount)
    val halfWidth = width / (2f * density)
    val halfHeight = height / (2f * density)
    val lensCenter = lens.x / density
    val lensHalfWidth = lens.halfWidth / density
    val lensHalfHeight = lens.halfHeight / density
    val lensStrength = 0.95f + 2.1f * lens.pressure
    var index = 0
    for (row in 0..rows) {
      val y = (row * regionHeight / rows - padding) / density
      for (column in 0..columns) {
        val x = (column * regionWidth / columns - padding) / density
        vertices[index] = x
        vertices[index + 1] = y
        bend(index, x - halfWidth, y - halfHeight, halfWidth, halfHeight, 3f, 1.5f, 16f)
        bend(index, x - lensCenter, y - halfHeight, lensHalfWidth, lensHalfHeight, lensStrength, 0f, 14f)
        vertices[index] *= density
        vertices[index + 1] *= density
        index += 2
      }
    }
    canvas.drawBitmapMesh(bitmap, columns, rows, vertices, 0, null, 0, paint)
  }

  private fun bend(
    index: Int, x: Float, y: Float, halfWidth: Float, halfHeight: Float, amplitude: Float, capBoost: Float, reach: Float
  ) {
    val radius = min(halfWidth, halfHeight)
    if (radius <= 0f) return
    val straightX = halfWidth - radius
    val straightY = halfHeight - radius
    val edgeX = x - x.coerceIn(-straightX, straightX)
    val edgeY = y - y.coerceIn(-straightY, straightY)
    val distance = sqrt(edgeX * edgeX + edgeY * edgeY)
    val depth = radius - distance
    if (distance <= 0.01f || depth <= -4f || depth >= reach) return
    // 网格沿正向推开采样点，较缓的肩部使相邻网格不会在高压下挤成折线。
    val strength = amplitude + capBoost * abs(edgeX) / distance
    val shift = smoothStep(-4f, 8f, depth) * (1f - smoothStep(8f, reach, depth)) * strength / distance
    vertices[index] += edgeX * shift
    vertices[index + 1] += edgeY * shift
  }
}

internal fun smoothStep(start: Float, end: Float, value: Float): Float {
  val fraction = ((value - start) / (end - start)).coerceIn(0f, 1f)
  return fraction * fraction * (3f - 2f * fraction)
}

// 分离盒式模糊使用滑动和，成本只取决于药丸附近的低分辨率像素面积。
private fun boxBlur(
  source: IntArray, output: IntArray, length: Int, lines: Int, step: Int, lineStep: Int, radius: Int
) {
  val count = radius * 2 + 1
  for (line in 0 until lines) {
    val start = line * lineStep
    var sum = 0L
    for (offset in -radius..radius) {
      sum += lanes(source[start + offset.coerceIn(0, length - 1) * step])
    }
    for (position in 0 until length) {
      output[start + position * step] = averagedColor(sum, count)
      val leave = (position - radius).coerceAtLeast(0)
      val enter = (position + radius + 1).coerceAtMost(length - 1)
      sum += lanes(source[start + enter * step]) - lanes(source[start + leave * step])
    }
  }
}

// 每个通道占 16 位，局部窗口内的颜色累加互不进位。
private fun lanes(color: Int): Long =
  ((color ushr 24).toLong() shl 48) or
    (((color ushr 16) and 255).toLong() shl 32) or
    (((color ushr 8) and 255).toLong() shl 16) or (color and 255).toLong()

private fun averagedColor(lanes: Long, count: Int): Int =
  (((lanes ushr 48).toInt() / count) shl 24) or
    ((((lanes ushr 32).toInt() and 65535) / count) shl 16) or
    ((((lanes ushr 16).toInt() and 65535) / count) shl 8) or
    ((lanes.toInt() and 65535) / count)
