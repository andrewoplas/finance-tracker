'use client'

import { SettingsHeading } from './settings-heading'
import { useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toast } from 'sonner'
import { useRouter } from 'next/navigation'
import { Profile } from '@/types/database'

interface ProfileSettingsProps {
  profile: Profile | null
  userEmail: string
}

export function ProfileSettings({ profile, userEmail }: ProfileSettingsProps) {
  const [displayName, setDisplayName] = useState(profile?.display_name || '')
  const [loading, setLoading] = useState(false)

  const supabase = createClient()
  const router = useRouter()

  const handleSave = async () => {
    setLoading(true)

    if (!profile) {
      toast.error('Profile not loaded yet')
      setLoading(false)
      return
    }
    const { error } = await supabase
      .from('profiles')
      .update({ display_name: displayName })
      .eq('id', profile.id)

    if (error) {
      toast.error('Failed to update profile')
      setLoading(false)
      return
    }

    toast.success('Profile updated!')
    setLoading(false)
    router.refresh()
  }

  return (
    <Card>
      <CardHeader>
        <SettingsHeading icon="profile" title="Profile" description="Your personal information." />
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="profile-email">Email</Label>
          <Input id="profile-email" value={userEmail} disabled />
        </div>

        <div className="space-y-2">
          <Label htmlFor="displayName">Display name</Label>
          <Input
            id="displayName"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Your name"
          />
        </div>

        <Button onClick={handleSave} disabled={loading}>
          {loading ? 'Saving...' : 'Save changes'}
        </Button>
      </CardContent>
    </Card>
  )
}
