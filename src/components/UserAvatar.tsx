import React, { useEffect, useMemo, useState } from 'react';
import { getDriveImageDisplayUrl } from '../services/googleDrive';

type AvatarSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

interface UserAvatarProps {
  name?: string;
  avatar?: string;
  size?: AvatarSize;
  className?: string;
  fallbackClassName?: string;
  imgWidth?: number;
}

const SIZE_CLASSES: Record<AvatarSize, string> = {
  xs: 'w-6 h-6 text-[11px]',
  sm: 'w-7 h-7 sm:w-8 sm:h-8 text-xs',
  md: 'w-10 h-10 text-sm',
  lg: 'w-12 h-12 text-lg',
  xl: 'w-[88px] h-[88px] text-2xl',
};

const DEFAULT_IMG_WIDTH: Record<AvatarSize, number> = {
  xs: 120,
  sm: 160,
  md: 200,
  lg: 240,
  xl: 360,
};

export const UserAvatar: React.FC<UserAvatarProps> = ({
  name = '',
  avatar,
  size = 'md',
  className = '',
  fallbackClassName = 'bg-[#2563EB] text-white',
  imgWidth,
}) => {
  const resolvedSrc = useMemo(() => {
    const raw = (avatar || '').trim();
    if (!raw) return '';
    return getDriveImageDisplayUrl(raw, imgWidth || DEFAULT_IMG_WIDTH[size]);
  }, [avatar, imgWidth, size]);

  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setHasError(false);
  }, [resolvedSrc]);

  const initial = (name || '').trim().charAt(0).toUpperCase() || '?';
  const sizeClass = SIZE_CLASSES[size];

  if (resolvedSrc && !hasError) {
    return (
      <div
        className={`relative rounded-full overflow-hidden shrink-0 bg-slate-200 ${sizeClass} ${className}`}
      >
        <img
          src={resolvedSrc}
          alt={name || 'รูปโปรไฟล์ผู้ใช้งาน'}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setHasError(true)}
          className="w-full h-full object-cover"
        />
      </div>
    );
  }

  return (
    <div
      aria-label={name || 'รูปโปรไฟล์ผู้ใช้งาน'}
      className={`rounded-full font-semibold flex items-center justify-center shrink-0 select-none ${sizeClass} ${fallbackClassName} ${className}`}
    >
      {initial}
    </div>
  );
};
