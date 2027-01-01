import './docs.css';
import type { Metadata } from 'next';
import { DocsLayout } from 'fumadocs-ui/layouts/docs';
import { RootProvider } from 'fumadocs-ui/provider/next';
import { BrandLogo } from '@/components/layout/brand-logo';
import { source } from '@/lib/docs-source';

export const metadata: Metadata = {
  title: { default: 'Documentation · Finance Tracker', template: '%s · Finance Tracker docs' },
  description: 'Use the app, connect an assistant, call the API and set up widget links.',
};

export default function DocsRootLayout({ children }: { children: React.ReactNode }) {
  // The app's own theme provider is already above this, so light and dark stay in step.
  return <RootProvider theme={{ enabled: false }} search={{ options: { api: '/api/docs-search' } }}>
    <div className="flex min-h-screen flex-col">
      <DocsLayout tree={source.getPageTree()} nav={{ title: <BrandLogo />, url: '/docs' }}
        links={[{ text: 'Open the app', url: '/dashboard' }, { text: 'Try the demo', url: '/demo' }]}>
        {children}
      </DocsLayout>
    </div>
  </RootProvider>;
}
