import { createRoot } from 'react-dom/client';

const host = document.getElementById('app');
if (host) createRoot(host).render(<div id="root">Atrium</div>);
