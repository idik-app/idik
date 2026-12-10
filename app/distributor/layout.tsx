import { Suspense } from "react";
import { UI_LAYERS } from "@/lib/ui/layers";
import DistributorLayoutClient from "./DistributorLayoutClient";

export default function DistributorLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <Suspense
      fallback={
        <div
          className={`relative ${UI_LAYERS.base} min-h-app min-w-0 bg-[#020617]/80 text-cyan-100 flex items-center justify-center text-cyan-500/80 text-sm`}
        >
          Memuat portal distributor…
        </div>
      }
    >
      <DistributorLayoutClient>{children}</DistributorLayoutClient>
    </Suspense>
  );
}
