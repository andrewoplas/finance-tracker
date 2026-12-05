import { Suspense } from 'react';
import { PageHeading } from '@/components/layout/page-heading';
import { ActivityTabs } from '@/components/layout/activity-tabs';
import { SmsWorkspace } from '@/components/sms/sms-workspace';
import { QuickLogWorkspace } from '@/components/sms/quick-log-workspace';
export default function DemoInbox() {
  return <div className="brand-page inbox-page space-y-6">
    <PageHeading title="Activity" description="Synthetic preview · Nothing is sent or saved." />
    <Suspense><ActivityTabs demo /></Suspense>
    <div className="surface"><SmsWorkspace demo /></div>
    <div className="surface"><QuickLogWorkspace demo /></div>
  </div>;
}
