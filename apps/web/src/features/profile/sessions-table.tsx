'use client';

import { ConfirmButton } from '@/components/form/confirm-button';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { SessionSummary } from '@/lib/api/types';
import { describeUserAgent, formatDateTime } from '@/lib/format';

export function SessionsTable({
  sessions,
  onRevoke,
  onRevokeOthers,
}: {
  sessions: SessionSummary[];
  onRevoke: (sessionId: string) => Promise<void>;
  onRevokeOthers: () => Promise<void>;
}) {
  const hasOthers = sessions.some((session) => !session.current);
  return (
    <div className="grid gap-3">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Dispositivo</TableHead>
            <TableHead>Inicio</TableHead>
            <TableHead>Última actividad</TableHead>
            <TableHead className="text-right">Acción</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {sessions.map((session) => (
            <TableRow key={session.id} data-testid="session-row">
              <TableCell>
                {describeUserAgent(session.userAgent)}
                {session.ipAddress ? (
                  <span className="block text-xs text-muted-foreground">
                    {session.ipAddress}
                  </span>
                ) : null}
              </TableCell>
              <TableCell>{formatDateTime(session.createdAt)}</TableCell>
              <TableCell>{formatDateTime(session.lastActiveAt)}</TableCell>
              <TableCell className="text-right">
                {session.current ? (
                  <Badge variant="secondary">Esta sesión</Badge>
                ) : (
                  <ConfirmButton
                    label="Cerrar"
                    ariaLabel={`Cerrar la sesión de ${describeUserAgent(session.userAgent)}`}
                    title="¿Cerrar esta sesión?"
                    description="El dispositivo dejará de tener acceso y tendrá que iniciar sesión de nuevo."
                    confirmLabel="Cerrar sesión"
                    onConfirm={() => onRevoke(session.id)}
                  />
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {hasOthers ? (
        <div>
          <ConfirmButton
            label="Cerrar las demás sesiones"
            title="¿Cerrar las demás sesiones?"
            description="Se cerrarán todas las sesiones excepto la de este dispositivo."
            confirmLabel="Cerrar las demás"
            variant="outline"
            onConfirm={onRevokeOthers}
          />
        </div>
      ) : null}
    </div>
  );
}
