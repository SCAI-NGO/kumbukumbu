// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Kumbu²'s AI mascot (AI actions spec §2): a bumblebee in line drawing, drawn as lucide draws its icons. `flying` flaps
 * its wings and bobs it, faster while `writing` (§8.2); still where the person asked for less motion (index.css).
 */
export function Bee({ size = 19, flying = false, writing = false, className = "" }: { size?: number; flying?: boolean; writing?: boolean; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      data-flying={flying ? (writing ? "fast" : "slow") : undefined}
      className={`k-bee flex-none text-accent-text ${className}`}
    >
      <g className="k-bee-body">
        <path className="k-bee-wing" d="M8.6 9.8C6.4 8.6 5.8 5.6 7.6 4.6c1.7-.9 3.2 1.4 2.9 4.9" />
        <path className="k-bee-wing" d="M11.6 9.6c.2-2.6 2-4.9 3.8-4.2 1.8.8.6 3.6-2 4.6" />
        <ellipse cx="11" cy="14" rx="6.5" ry="4.5" />
        <path d="M9 9.8v8.4M12.5 9.6v8.8" />
        <path d="M4.5 14 3 14.6" />
        <circle cx="18.7" cy="13" r="2" />
        <path d="M19.6 11.2c.4-1.4 1.2-2.2 2.2-2.5" />
      </g>
    </svg>
  );
}
