package expo.modules.lijiglass

import android.content.Context
import android.graphics.Canvas
import android.graphics.Rect
import android.os.Build
import android.view.View
import android.view.ViewParent
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView
import java.util.WeakHashMap

class LijiGlassSourceView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  internal var sourceKey = ""
  internal var generation = 0L
    private set
  internal var pageDrawing: GlassPageDrawing? = null
    private set

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    GlassSources.add(this)
    invalidate()
  }

  override fun onDetachedFromWindow() {
    GlassSources.remove(this)
    if (Build.VERSION.SDK_INT >= 33) pageDrawing?.clear()
    pageDrawing = null
    super.onDetachedFromWindow()
  }

  // React Native 已按 Yoga 量测和摆放子视图，包装层仅占据页面分配给它的空间。
  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    setMeasuredDimension(MeasureSpec.getSize(widthMeasureSpec), MeasureSpec.getSize(heightMeasureSpec))
  }

  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
    if (changed) generation++
  }

  override fun onDescendantInvalidated(child: View, target: View) {
    generation++
    super.onDescendantInvalidated(child, target)
  }

  @Suppress("DEPRECATION")
  override fun invalidateChildInParent(location: IntArray, dirty: Rect): ViewParent? {
    // API 24、25 会沿旧的子视图失效回调通知祖先。
    if (Build.VERSION.SDK_INT < 26) generation++
    return super.invalidateChildInParent(location, dirty)
  }

  override fun onViewAdded(child: View) {
    super.onViewAdded(child)
    generation++
  }

  override fun onViewRemoved(child: View) {
    super.onViewRemoved(child)
    generation++
  }

  override fun dispatchDraw(canvas: Canvas) {
    if (Build.VERSION.SDK_INT < 33 || !canvas.isHardwareAccelerated || width <= 0 || height <= 0) {
      super.dispatchDraw(canvas)
      return
    }

    val page = pageDrawing ?: GlassPageDrawing().also { pageDrawing = it }
    // 页面和底栏共用这份绘制指令，滤镜只处理底栏附近输出的小块像素。
    page.record(width, height) { super.dispatchDraw(it) }
    page.draw(canvas)
  }
}

internal object GlassSources {
  private val sources = WeakHashMap<LijiGlassSourceView, Unit>()

  fun add(view: LijiGlassSourceView) {
    sources[view] = Unit
  }

  fun remove(view: LijiGlassSourceView) {
    sources.remove(view)
  }

  fun find(backdrop: LijiGlassBackdropView, key: String): LijiGlassSourceView? {
    if (key.isEmpty()) return null
    return sources.keys.firstOrNull {
      it.sourceKey == key && it.appContext === backdrop.appContext &&
        it.rootView === backdrop.rootView && it.isShown && it.width > 0 && it.height > 0
    }
  }
}
