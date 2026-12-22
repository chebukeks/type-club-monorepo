// Install window.api before evaluating the shared renderer. Static imports
// let Vite put the stylesheet and renderer in the initial document.
import './tauri'
import './main'

// Cancel only the WebView menu. Custom editor and sidebar handlers still receive the event.
window.addEventListener('contextmenu', event => event.preventDefault(), true)
