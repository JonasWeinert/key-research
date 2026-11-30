import '../../../../apps/key/src/renderer/native.css';
import './service-fixtures.css';
document.documentElement.dataset.theme = new URLSearchParams(location.search).get('theme') === 'dark' ? 'dark' : 'light';
