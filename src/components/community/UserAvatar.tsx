'use client';

import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { cn } from '@/components/ui/utils';
import { type Identity, displayName, initialsOf } from '@/lib/identity-cache';
import { toSrcSet } from '@/lib/responsive-image';

interface UserAvatarProps {
  identity?: Identity;
  className?: string;
  /** Rendered width, for picking a resized copy (`sizes`); the default fits the 36 px avatar. */
  sizes?: string;
}

export function UserAvatar({ identity, className, sizes = '48px' }: UserAvatarProps) {
  const name = displayName(identity);
  return (
    <Avatar className={cn('size-9 border border-emerald-100 bg-emerald-50', className)}>
      {identity?.avatarUrl && (
        <AvatarImage
          src={identity.avatarUrl}
          srcSet={toSrcSet(identity.avatarVariants)}
          sizes={identity.avatarVariants?.length ? sizes : undefined}
          alt=""
        />
      )}
      <AvatarFallback className="bg-emerald-50 text-xs font-semibold text-emerald-700" aria-hidden="true">
        {identity ? initialsOf(name) : ''}
      </AvatarFallback>
    </Avatar>
  );
}
