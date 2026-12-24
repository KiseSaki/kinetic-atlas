package expo.modules.lijiglass

import android.content.Context
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Path
import android.os.Build
import android.view.View
import android.view.ViewTreeObserver
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView
import kotlin.math.min

class LijiGlassBackdropView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  internal var sourceKey = ""
    set(value) {
      if (field == value) return
      field = value
      invalidate()
    }
  internal var lensX = 0f
    set(value) { field = redrawOnChange(field, value) }
  internal var lensWidth = 0f
    set(value) { field = redrawOnChange(field, value) }
  internal var lensHeight = 0f
    set(value) { field = redrawOnChange(field, value) }
  internal var pressure = 0f
    set(value) { field = redrawOnChange(field, value) }

  private val toRoot = Matrix()
  private val fromRoot = Matrix()
  private val nextMapping = Matrix()
  private val mapping = Matrix()
  private val clip = Path()
  private val lens = GlassLens()
  private var software: SoftwareGlass? = null
  private var hardware: HardwareGlass? = null
  private var hardwareAvailable = true
  private var source: LijiGlassSourceView? = null
  private var sourceGeneration = Long.MIN_VALUE
  private var sampleGeneration = 0L
  private var observer: ViewTreeObserver? = null
  private var scrolled = false
  private val onScroll = ViewTreeObserver.OnScrollChangedListener { scrolled = true }
  private val onPreDraw = ViewTreeObserver.OnPreDrawListener {
    refreshSource()
    true
  }

  init {
    setWillNotDraw(false)
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    observer = viewTreeObserver.also {
      it.addOnPreDrawListener(onPreDraw)
      it.addOnScrollChangedListener(onScroll)
    }
    invalidate()
  }

  override fun onDetachedFromWindow() {
    (observer?.takeIf { it.isAlive } ?: viewTreeObserver).let {
      it.removeOnPreDrawListener(onPreDraw)
      it.removeOnScrollChangedListener(onScroll)
    }
    observer = null
    source = null
    sampleGeneration++
    if (Build.VERSION.SDK_INT >= 33) hardware?.clear()
    hardware = null
    software = null
    super.onDetachedFromWindow()
  }

  override fun onSizeChanged(width: Int, height: Int, oldWidth: Int, oldHeight: Int) {
    super.onSizeChanged(width, height, oldWidth, oldHeight)
    clip.reset()
    val radius = min(width, height) / 2f
    clip.addRoundRect(0f, 0f, width.toFloat(), height.toFloat(), radius, radius, Path.Direction.CW)
    sampleGeneration++
  }

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    if (width <= 0 || height <= 0) return
    val density = resources.displayMetrics.density
    source?.takeIf { it.sourceKey == sourceKey }?.let { drawPage(canvas, it, density) }
  }

  private fun drawPage(canvas: Canvas, page: LijiGlassSourceView, density: Float) {
    lens.x = lensX * density
    lens.halfWidth = lensWidth * density / 2
    lens.halfHeight = lensHeight * density / 2
    lens.pressure = pressure
    if (Build.VERSION.SDK_INT >= 33 && canvas.isHardwareAccelerated && hardwareAvailable) {
      val drawing = page.pageDrawing ?: return
      try {
        val renderer = hardware ?: HardwareGlass().also { hardware = it }
        renderer.draw(canvas, drawing, mapping, width, height, sampleGeneration, density, lens)
        return
      } catch (_: IllegalArgumentException) {
        hardwareAvailable = false
        hardware?.clear()
        hardware = null
      }
    }
    val saved = canvas.save()
    canvas.clipPath(clip)
    val renderer = software ?: SoftwareGlass().also { software = it }
    renderer.draw(canvas, page, mapping, width, height, sampleGeneration, density, lens)
    canvas.restoreToCount(saved)
  }

  private fun refreshSource() {
    val candidate = if (isShown) GlassSources.find(this, sourceKey) else null
    if (candidate == null || !mapToBackdrop(candidate)) {
      if (source != null) {
        source = null
        sampleGeneration++
        if (Build.VERSION.SDK_INT >= 33) hardware?.clear()
        invalidate()
      }
      return
    }

    // 预绘制回调只处理系统已调度的帧，静止页面不会持续触发采样。
    if (source !== candidate || sourceGeneration != candidate.generation || mapping != nextMapping || scrolled) {
      if (source !== candidate && Build.VERSION.SDK_INT >= 33) hardware?.clear()
      source = candidate
      sourceGeneration = candidate.generation
      mapping.set(nextMapping)
      scrolled = false
      sampleGeneration++
      invalidate()
    }
  }

  private fun mapToBackdrop(page: LijiGlassSourceView): Boolean {
    localToRoot(this, toRoot)
    if (!toRoot.invert(fromRoot)) return false
    localToRoot(page, toRoot)
    nextMapping.setConcat(fromRoot, toRoot)
    return true
  }

  private fun redrawOnChange(previous: Float, next: Float): Float {
    if (previous != next) invalidate()
    return next
  }
}

internal class GlassLens {
  var x = 0f
  var halfWidth = 0f
  var halfHeight = 0f
  var pressure = 0f
}

// 坐标沿共同的视图树转换，包含栏的抬升、缩放及祖先的滚动偏移。
private fun localToRoot(view: View, output: Matrix) {
  output.reset()
  var child = view
  while (true) {
    val parent = child.parent as? View ?: return
    output.postConcat(child.matrix)
    output.postTranslate((child.left - parent.scrollX).toFloat(), (child.top - parent.scrollY).toFloat())
    child = parent
  }
}
