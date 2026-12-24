package expo.modules.lijiglass

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class LijiGlassSourceModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("LijiGlassSource")

    View(LijiGlassSourceView::class) {
      Prop("sourceKey") { view: LijiGlassSourceView, key: String? ->
        view.sourceKey = key.orEmpty()
      }
    }
  }
}

class LijiGlassBackdropModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("LijiGlassBackdrop")

    View(LijiGlassBackdropView::class) {
      Prop("sourceKey") { view: LijiGlassBackdropView, key: String? ->
        view.sourceKey = key.orEmpty()
      }
      Prop("lensX") { view: LijiGlassBackdropView, value: Float? ->
        view.lensX = value.finite()
      }
      Prop("lensWidth") { view: LijiGlassBackdropView, value: Float? ->
        view.lensWidth = value.finite().coerceAtLeast(0f)
      }
      Prop("lensHeight") { view: LijiGlassBackdropView, value: Float? ->
        view.lensHeight = value.finite().coerceAtLeast(0f)
      }
      Prop("pressure") { view: LijiGlassBackdropView, value: Float? ->
        view.pressure = value.finite().coerceIn(0f, 1f)
      }
    }
  }
}

private fun Float?.finite(): Float = this?.takeIf(Float::isFinite) ?: 0f
