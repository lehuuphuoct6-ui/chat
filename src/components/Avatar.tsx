import { Users } from 'lucide-react';
import { getAvatarGradient, getInitials } from '../lib/format';

interface AvatarProps {
  name?: string | null;
  url?: string | null;
  seed?: string | null;
  isGroup?: boolean;
  isOnline?: boolean;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
}

const SIZE_CLASSES: Record<NonNullable<AvatarProps['size']>, string> = {
  xs: 'w-6 h-6 text-[10px]',
  sm: 'w-8 h-8 text-xs',
  md: 'w-10 h-10 text-sm',
  lg: 'w-12 h-12 text-base',
  xl: 'w-16 h-16 text-xl',
};

export function Avatar({
  name,
  url,
  seed,
  isGroup = false,
  isOnline,
  size = 'md',
}: AvatarProps) {
  const gradient = getAvatarGradient(seed || name);
  const sizeClass = SIZE_CLASSES[size];

  return (
    <div className="relative inline-flex shrink-0">
      {url ? (
        <img
          src={url}
          alt={name || 'Avatar'}
          className={`${sizeClass} rounded-full object-cover ring-1 ring-white/10`}
        />
      ) : (
        <div
          className={`${sizeClass} rounded-full bg-gradient-to-br ${gradient} flex items-center justify-center font-semibold text-white ring-1 ring-white/10 select-none`}
        >
          {isGroup ? (
            <Users className="w-1/2 h-1/2 opacity-95" />
          ) : (
            getInitials(name)
          )}
        </div>
      )}

      {typeof isOnline === 'boolean' && (
        <span
          title={isOnline ? 'Đang trực tuyến' : 'Ngoại tuyến'}
          className={`absolute bottom-0 right-0 block rounded-full ring-2 ring-slate-900 ${
            size === 'xs' || size === 'sm' ? 'w-2.5 h-2.5' : 'w-3 h-3'
          } ${isOnline ? 'bg-emerald-400' : 'bg-slate-500'}`}
        />
      )}
    </div>
  );
}
