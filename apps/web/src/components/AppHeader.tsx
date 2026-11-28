'use client';

import { LogOut } from 'lucide-react';
import { Avatar, Logo } from '@/components/common';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown';
import { useIdentity } from '@/lib/identity';

export function AppHeader() {
  const { identity, signOut } = useIdentity();
  return (
    <header className="container flex h-16 items-center justify-between">
      <Logo />
      {identity && (
        <DropdownMenu>
          <DropdownMenuTrigger className="flex items-center gap-2.5 rounded-full py-1 pl-1 pr-3 transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <Avatar name={identity.name} seed={identity.avatarSeed} size={30} />
            <span className="text-sm font-medium">{identity.name}</span>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>Signed in on this browser</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem destructive onSelect={() => void signOut()}>
              <LogOut /> Sign out of this device
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </header>
  );
}
