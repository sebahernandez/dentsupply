import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'DentSupplyBot',
  description:
    'Cómo funciona DentSupplyBot, el rastreador de DentSupply, y cómo pedir que no visite tu sitio.',
};

export default function BotPage() {
  return (
    <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-8">
      <div className="grid gap-4">
        <h1 className="font-heading text-2xl font-semibold">DentSupplyBot</h1>
        <p className="text-sm text-muted-foreground">
          DentSupplyBot es el rastreador de DentSupply. Si lo viste en los
          registros de tu sitio, esto es lo que hace y lo que no.
        </p>
        <ul className="grid list-disc gap-2 pl-5 text-sm">
          <li>
            Solo lee el marcado de producto schema.org de los sitios cuyos
            dueños lo autorizaron.
          </li>
          <li>Respeta robots.txt y su directiva Crawl-delay.</li>
          <li>Hace como máximo 1 solicitud por segundo.</li>
          <li>Nunca resuelve CAPTCHAs ni intenta saltarse bloqueos.</li>
        </ul>
        <h2 className="font-heading text-lg font-semibold">
          Pedir que no visite tu sitio
        </h2>
        <p className="text-sm">
          Si no quieres que DentSupplyBot visite tu sitio, escríbenos desde el
          sitio de DentSupply indicando tu dominio y dejaremos de rastrearlo.
          También puedes bloquearlo en tu robots.txt.
        </p>
      </div>
    </main>
  );
}
