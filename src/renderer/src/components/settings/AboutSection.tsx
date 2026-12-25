import { useState } from 'react'
import { ScrollText } from 'lucide-react'
import { Button } from '../ui/button'
import { ABOUT_COPY } from '../../lib/about-copy'
import { LicensesDialog } from './LicensesDialog'

export function AboutSection() {
  const [isReading, setIsReading] = useState(false)
  return (
    <div className="space-y-4">
      <div>
        <p className="text-sm font-medium">{ABOUT_COPY.name}</p>
        <p className="text-xs text-muted-foreground">Version {__APP_VERSION__}</p>
      </div>
      <div className="space-y-2 text-xs text-muted-foreground">
        <p>{ABOUT_COPY.copyright}</p>
        <p>{ABOUT_COPY.license}</p>
        <p>{ABOUT_COPY.privacy}</p>
        <p>{ABOUT_COPY.trademark}</p>
      </div>
      <Button
        variant="outline"
        size="sm"
        data-testid="about-licenses"
        onClick={() => {
          setIsReading(true)
        }}
      >
        <ScrollText className="mr-1 h-3 w-3" />
        {ABOUT_COPY.readLicenses}
      </Button>
      <LicensesDialog open={isReading} onOpenChange={setIsReading} />
    </div>
  )
}
