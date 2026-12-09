import type { ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";

export default function TeamProfileLink({
  teamId,
  label,
  children,
}: {
  teamId: string;
  label: string;
  children: ReactNode;
}) {
  const { pathname, search, hash } = useLocation();
  return (
    <Link
      className="sq-team-profile-link"
      to={`/equipes/${encodeURIComponent(teamId)}`}
      state={{ returnTo: `${pathname}${search}${hash}` }}
      aria-label={label}
    >
      {children}
    </Link>
  );
}
