function getWindowInfo() {
  try {
    if (wx.getWindowInfo) return wx.getWindowInfo();
    return wx.getSystemInfoSync();
  } catch (error) {
    return { windowWidth: 375, statusBarHeight: 20 };
  }
}

function getCustomNavigationMetrics() {
  const windowInfo = getWindowInfo() || {};
  const width = Number(windowInfo.windowWidth) || 375;
  const statusBarHeight = Number(windowInfo.statusBarHeight) || 20;
  let menuRect = null;
  try {
    menuRect = wx.getMenuButtonBoundingClientRect && wx.getMenuButtonBoundingClientRect();
  } catch (error) {
    menuRect = null;
  }
  const validRect = menuRect && menuRect.width > 0 && menuRect.height > 0 && menuRect.top >= statusBarHeight;
  const top = validRect ? menuRect.top : statusBarHeight + 6;
  const height = validRect ? menuRect.height : 32;
  const left = validRect ? menuRect.left : width - 96;
  return {
    top,
    height,
    reservedRight: Math.max(12, width - left + 8),
  };
}

module.exports = { getCustomNavigationMetrics };


