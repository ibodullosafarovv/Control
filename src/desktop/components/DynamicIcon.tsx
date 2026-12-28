import React from 'react';
import {
  BookOpen, Brain, Briefcase, Clock, Code, Coffee, Compass, Feather, Flame, Folder,
  GraduationCap, Heart, Home, Music, PenTool, Shield, Sparkles, Target, Trophy, Zap,
  type LucideIcon,
} from 'lucide-react';

// Modes and folders use a small set. Older workspaces can contain any Lucide name.
const builtIn: Record<string, LucideIcon> = {
  BookOpen, Brain, Briefcase, Clock, Code, Coffee, Compass, Feather, Flame, Folder,
  GraduationCap, Heart, Home, Music, PenTool, Shield, Sparkles, Target, Trophy, Zap,
};
const SavedIcon = React.lazy(() => import('./SavedIcon'));

interface DynamicIconProps {
  name: string;
  className?: string;
  size?: number;
  style?: React.CSSProperties;
}

export const DynamicIcon: React.FC<DynamicIconProps> = ({ name, className = 'w-5 h-5', size, style }) => {
  const props = { className, size, style };
  if (Object.hasOwn(builtIn, name)) {
    const Icon = builtIn[name];
    return <Icon {...props} />;
  }
  return (
    <React.Suspense fallback={<Compass {...props} />}>
      <SavedIcon name={name} {...props} />
    </React.Suspense>
  );
};
