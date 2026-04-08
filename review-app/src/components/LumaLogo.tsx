type LumaLogoProps = {
  className?: string
  title?: string
}

export function LumaLogo({ className, title = 'Luma' }: LumaLogoProps) {
  return <img className={className} src="/logo.svg" alt={title} />
}
