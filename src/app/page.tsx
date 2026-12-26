export default function Home() {
  return (
    <main className="min-h-screen">
      <nav className="mx-auto flex max-w-6xl items-center justify-between px-6 py-5">
        <div className="flex items-center gap-3">
          <div className="grid size-10 place-items-center rounded-xl bg-[#18382b] text-lg font-bold text-white">R</div>
          <span className="text-lg font-semibold tracking-tight">RestauVoice</span>
        </div>
        <a
          href="/status"
          className="rounded-full border border-[#d9ddd5] bg-white px-5 py-2.5 text-sm font-medium shadow-sm"
        >
          Vérifier le système
        </a>
      </nav>

      <section className="mx-auto grid max-w-6xl gap-10 px-6 pb-16 pt-12 lg:grid-cols-[1.15fr_0.85fr] lg:items-center lg:pt-20">
        <div>
          <div className="mb-6 inline-flex rounded-full border border-[#cad8c9] bg-[#edf4ec] px-3 py-1 text-sm font-medium text-[#31533e]">
            Assistant vocal pour restaurants
          </div>
          <h1 className="max-w-3xl text-5xl font-semibold leading-[1.05] tracking-tight text-[#172019] sm:text-6xl">
            Vos appels sont pris. Vos commandes aussi.
          </h1>
          <p className="mt-6 max-w-xl text-lg leading-8 text-[#667066]">
            RestauVoice répond à vos clients, enregistre les commandes et réservations,
            puis informe votre équipe sur Telegram.
          </p>
          <div className="mt-9 flex flex-wrap gap-3">
            <button className="rounded-xl bg-[#18382b] px-6 py-3.5 font-medium text-white shadow-lg shadow-[#18382b]/10">
              Configurer mon restaurant
            </button>
            <button className="rounded-xl border border-[#d8ddd5] bg-white px-6 py-3.5 font-medium">
              Voir les commandes
            </button>
          </div>
        </div>

        <div className="rounded-[2rem] border border-[#dde2da] bg-white p-5 shadow-[0_24px_80px_rgba(36,56,43,0.12)]">
          <div className="rounded-[1.35rem] bg-[#18382b] p-6 text-white">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-white/60">Assistant vocal</p>
                <p className="mt-1 font-semibold">Restaurant Le Gourmet</p>
              </div>
              <span className="flex items-center gap-2 rounded-full bg-white/10 px-3 py-1.5 text-xs">
                <span className="size-2 rounded-full bg-[#71dc9a]" />
                En ligne
              </span>
            </div>
            <div className="mt-8 flex h-20 items-end justify-center gap-2">
              {[35, 58, 78, 48, 92, 64, 82, 42, 70, 52, 88, 46].map((height, index) => (
                <span
                  key={index}
                  className="w-1.5 rounded-full bg-[#a8cbb4]"
                  style={{ height: `${height}%` }}
                />
              ))}
            </div>
          </div>

          <div className="mt-5 grid grid-cols-2 gap-3">
            <div className="rounded-2xl border border-[#e7eae4] p-4">
              <p className="text-sm text-[#7a8178]">Appels aujourd’hui</p>
              <p className="mt-2 text-3xl font-semibold">24</p>
            </div>
            <div className="rounded-2xl border border-[#e7eae4] p-4">
              <p className="text-sm text-[#7a8178]">Commandes prises</p>
              <p className="mt-2 text-3xl font-semibold">18</p>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
