/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Entry of the isolated «برمجة الموقع» page (dev.menuplus.io). It loads nothing from the
 * platform: no site styles, no service worker, no SEO — only the chat and its own stylesheet.
 */

import { createRoot } from 'react-dom/client';
import { installCsrfFetchInterceptor } from '../utils/csrf';
import { DevConsole } from './DevConsole';
import './dev-console.css';

installCsrfFetchInterceptor();

createRoot(document.getElementById('dev-root')!).render(<DevConsole />);
