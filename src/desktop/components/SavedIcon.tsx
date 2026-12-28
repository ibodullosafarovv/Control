import * as Icons from 'lucide-react';

// Accept exported aliases for real icons, but never render a helper or provider.
const icons = new Set<unknown>(Object.values(Icons.icons));

export default function SavedIcon({ name, ...props }: Icons.LucideProps & { name: string }) {
  const candidate = Icons[name as keyof typeof Icons];
  const Icon = icons.has(candidate) ? candidate as Icons.LucideIcon : Icons.Compass;
  return <Icon {...props} />;
}
