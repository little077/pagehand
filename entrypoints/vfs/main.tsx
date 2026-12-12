import { createRoot } from 'react-dom/client';
import '../sidepanel/styles.css';
import { VfsPage } from './VfsPage';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root');

createRoot(root).render(<VfsPage />);
