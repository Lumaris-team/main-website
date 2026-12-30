// Loading overlay with blur effect and Lumaris logo
// Shows during authentication and data loading

let overlay = null;

export function showLoadingOverlay() {
  if (overlay) return;
  
  overlay = document.createElement('div');
  overlay.id = 'loading-overlay';
  overlay.setAttribute('role', 'status');
  overlay.setAttribute('aria-label', 'Chargement');
  overlay.innerHTML = `
    <div class="loading-content">
      <img src="https://shared-assets.lumaris.fr.eu.org/logo/logo.png" alt="" class="loading-logo">
      <div class="loading-spinner"></div>
    </div>
  `;
  
  const style = document.createElement('style');
  style.textContent = `
    #loading-overlay {
      position: fixed;
      top: 0;
      left: 0;
      width: 100%;
      height: 100%;
      background: #070913;
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 9999;
      opacity: 0;
      transition: opacity 0.3s ease;
    }
    html[data-auth-pending] #loading-overlay {
      visibility: visible !important;
    }
    #loading-overlay.visible {
      opacity: 1;
    }
    .loading-content {
      text-align: center;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 24px;
    }
    .loading-logo {
      width: 56px;
      height: 56px;
      object-fit: contain;
    }
    .loading-spinner {
      position: relative;
      width: 96px;
      height: 3px;
      overflow: hidden;
      border-radius: 99px;
      background: rgba(255, 255, 255, 0.12);
    }
    .loading-spinner::after {
      content: '';
      position: absolute;
      inset: 0;
      width: 40%;
      border-radius: inherit;
      background: #a3e0f0;
      animation: lumaris-loading 1.1s cubic-bezier(.6, 0, .4, 1) infinite;
    }
    @keyframes lumaris-loading {
      from { transform: translateX(-100%); }
      to { transform: translateX(250%); }
    }
    @media (prefers-reduced-motion: reduce) {
      .loading-spinner::after { width: 100%; animation: none; }
    }
  `;
  
  document.head.appendChild(style);
  document.body.appendChild(overlay);
  
  // Trigger animation
  requestAnimationFrame(() => {
    overlay.classList.add('visible');
  });
}

export function hideLoadingOverlay() {
  if (!overlay) return;
  
  overlay.classList.remove('visible');
  
  setTimeout(() => {
    if (overlay && overlay.parentNode) {
      overlay.parentNode.removeChild(overlay);
      overlay = null;
    }
  }, 300);
}
