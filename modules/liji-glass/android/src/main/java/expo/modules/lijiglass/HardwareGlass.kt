package expo.modules.lijiglass

import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.RenderEffect
import android.graphics.RenderNode
import android.graphics.RuntimeShader
import android.graphics.Shader
import androidx.annotation.RequiresApi
import kotlin.math.ceil

internal const val GLASS_PADDING_DP = 26f

@RequiresApi(33)
internal class GlassPageDrawing {
  private val page = RenderNode("力迹玻璃页面").apply { setClipToBounds(true) }

  fun record(width: Int, height: Int, drawChildren: (Canvas) -> Unit) {
    page.setPosition(0, 0, width, height)
    val recording = page.beginRecording(width, height)
    try {
      drawChildren(recording)
    } finally {
      page.endRecording()
    }
  }

  fun draw(canvas: Canvas) {
    if (page.hasDisplayList()) canvas.drawRenderNode(page)
  }

  fun clear() {
    page.discardDisplayList()
  }
}

@RequiresApi(33)
internal class HardwareGlass {
  private val sample = RenderNode("力迹玻璃局部").apply { setClipToBounds(true) }
  private val shader = RuntimeShader(REFRACTION)
  private var blur: RenderEffect? = null
  private var density = 0f
  private var width = 0
  private var height = 0
  private var lensX = 0f
  private var lensWidth = 0f
  private var lensHeight = 0f
  private var pressure = 0f
  private var generation = Long.MIN_VALUE

  fun draw(
    canvas: Canvas,
    page: GlassPageDrawing,
    mapping: Matrix,
    width: Int,
    height: Int,
    generation: Long,
    density: Float,
    lens: GlassLens
  ) {
    val padding = ceil(GLASS_PADDING_DP * density).toInt()
    val sizeChanged = this.width != width || this.height != height || this.density != density
    if (sizeChanged || this.generation != generation || !sample.hasDisplayList()) {
      val sampleWidth = width + padding * 2
      val sampleHeight = height + padding * 2
      sample.setPosition(0, 0, sampleWidth, sampleHeight)
      val recording = sample.beginRecording(sampleWidth, sampleHeight)
      try {
        recording.translate(padding.toFloat(), padding.toFloat())
        recording.concat(mapping)
        page.draw(recording)
      } finally {
        sample.endRecording()
      }
      this.generation = generation
    }

    if (this.density != density || blur == null) {
      val radius = 3.8f * density
      blur = RenderEffect.createBlurEffect(radius, radius, Shader.TileMode.CLAMP)
      this.density = density
    }
    if (sizeChanged || this.lensX != lens.x || lensWidth != lens.halfWidth ||
      lensHeight != lens.halfHeight || pressure != lens.pressure
    ) {
      shader.setFloatUniform("rail", width / 2f, height / 2f)
      shader.setFloatUniform("lens", lens.x, lens.halfWidth, lens.halfHeight, lens.pressure)
      shader.setFloatUniform("density", density)
      shader.setFloatUniform("padding", padding.toFloat())
      val refraction = RenderEffect.createRuntimeShaderEffect(shader, "page")
      sample.setRenderEffect(RenderEffect.createChainEffect(refraction, checkNotNull(blur)))
      this.width = width
      this.height = height
      lensX = lens.x
      lensWidth = lens.halfWidth
      lensHeight = lens.halfHeight
      pressure = lens.pressure
    }

    val saved = canvas.save()
    canvas.translate(-padding.toFloat(), -padding.toFloat())
    canvas.drawRenderNode(sample)
    canvas.restoreToCount(saved)
  }

  fun clear() {
    sample.discardDisplayList()
  }

  companion object {
    // 底托带轻微折光；按压处则让镜片曲面主导，并把底托内侧的采样边界逐步淡开。
    private const val REFRACTION = """
      uniform shader page;
      uniform float2 rail;
      uniform float4 lens;
      uniform float density;
      uniform float padding;

      float2 capsuleEdge(float2 delta, float2 halfSize) {
        float2 straight = halfSize - min(halfSize.x, halfSize.y);
        return delta - clamp(delta, -straight, straight);
      }

      float band(float depth, float peak, float reach) {
        return smoothstep(-1.3, peak, depth) * (1.0 - smoothstep(peak, reach, depth));
      }

      half4 main(float2 point) {
        float2 position = (point - padding) / density;
        float2 frame = rail / density;
        float2 edge = capsuleEdge(position - frame, frame);
        float distance = length(edge);
        float depth = min(frame.x, frame.y) - distance;
        float coverage = smoothstep(-0.60 / density, 0.60 / density, depth);
        if (coverage <= 0.0) return half4(0.0);

        float2 outward = edge / max(distance, 0.01);
        float railStrength = mix(2.6, 5.0, abs(outward.x));
        float2 shift = outward * band(depth, 2.6, 14.0) * railStrength;
        if (lens.w > 0.001 && min(lens.y, lens.z) > 0.0) {
          float2 size = lens.yz / density;
          float2 relative = position - float2(lens.x / density, frame.y);
          float2 rim = capsuleEdge(relative, size);
          float rimDistance = length(rim);
          float lensDepth = min(size.x, size.y) - rimDistance;
          float merge = lens.w * smoothstep(-2.0, 4.0, lensDepth);
          float2 lensNormal = rim / max(rimDistance, 0.01);
          float lensStrength = mix(4.3, 8.6, abs(lensNormal.x));
          float2 lensShift = lensNormal * band(lensDepth, 3.6, 14.0) * lensStrength + relative * 0.045;
          shift = mix(shift, lensShift, merge);
          coverage *= mix(1.0, smoothstep(0.0, 5.5, depth), merge);
        }
        return page.eval(point - shift * density) * half(coverage);
      }
    """
  }
}
