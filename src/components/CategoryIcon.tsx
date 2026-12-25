import { Baby, Briefcase, Car, FileText, ShieldAlert, User } from 'lucide-react';
import { normalizeCategory, type CaseCategory } from '../lib/categories';

export function CategoryIcon({
  category,
  className = 'h-4 w-4',
}: {
  category: CaseCategory | string | null | undefined;
  className?: string;
}) {
  switch (normalizeCategory(category)) {
    case 'missing_child':
      return <Baby className={className} />;
    case 'missing_elderly':
      return <ShieldAlert className={className} />;
    case 'missing_vehicle':
      return <Car className={className} />;
    case 'missing_belongings':
      return <Briefcase className={className} />;
    case 'missing_documents':
      return <FileText className={className} />;
    case 'missing_person':
    default:
      return <User className={className} />;
  }
}
