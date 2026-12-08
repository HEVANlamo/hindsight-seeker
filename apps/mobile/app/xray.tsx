import { Redirect, useLocalSearchParams } from 'expo-router'
import React from 'react'

export default function XRayDeepLinkRedirect() {
  const params = useLocalSearchParams<{ mint?: string | string[]; nonce?: string | string[] }>()
  const mintParam = Array.isArray(params.mint) ? params.mint[0] : params.mint
  const firstNonce = Array.isArray(params.nonce) ? params.nonce[0] : params.nonce
  const [fallbackNonce] = React.useState(() => String(Date.now()))

  return (
    <Redirect
      href={{
        pathname: '/(tabs)',
        params: mintParam ? { mint: mintParam, nonce: firstNonce || fallbackNonce } : {},
      }}
    />
  )
}
