import { PageHeader } from '@/components/PageHeader';
import { StatementImport } from '@/components/StatementImport';

export default function ImportPage() {
  return (
    <>
      <PageHeader title="Import a statement" back="/add" />
      <StatementImport />
    </>
  );
}
