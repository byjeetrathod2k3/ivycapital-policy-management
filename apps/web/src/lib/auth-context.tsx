'use client';

import React, { createContext, useCallback, useContext, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from './api';
import { hasPermission, PermissionCode } from '@ivy/permissions';

export interface AuthUserDto {
  userId: string;
  organizationId: string;
  email: string;
  fullName: string;
  roles: string[];
  permissions: string[];
  branchId?: string | null;
}

export interface OrganizationDto {
  id: string;
  name: string;
  tagline: string;
  logoUrl?: string;
  primaryColor?: string;
  accentColor?: string;
  timezone?: string;
}

interface AuthContextValue {
  user: AuthUserDto | null;
  organization: OrganizationDto | null;
  isLoading: boolean;
  can: (perm: PermissionCode | PermissionCode[]) => boolean;
  refreshMe: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['auth', 'me'],
    queryFn: async () => {
      try {
        return await apiRequest<{ user: AuthUserDto; organization: OrganizationDto }>('/auth/me');
      } catch {
        return null;
      }
    },
    retry: false,
    staleTime: 60_000,
  });

  const user = data?.user ?? null;
  const organization = data?.organization ?? null;

  const can = useCallback(
    (perm: PermissionCode | PermissionCode[]) => {
      if (!user) return false;
      return hasPermission(user.permissions, perm);
    },
    [user],
  );

  const refreshMe = useCallback(async () => {
    await refetch();
  }, [refetch]);

  const logout = useCallback(async () => {
    try {
      await apiRequest('/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    queryClient.setQueryData(['auth', 'me'], null);
    queryClient.clear();
  }, [queryClient]);

  const value = useMemo(
    () => ({ user, organization, isLoading, can, refreshMe, logout }),
    [user, organization, isLoading, can, refreshMe, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
