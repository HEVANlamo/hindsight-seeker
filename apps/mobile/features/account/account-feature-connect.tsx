import React from 'react'
import { Text } from 'react-native'
import { useSeekerWallet } from '@/components/seeker-wallet-provider'
import { SpringPressable } from '@/src/components/SpringPressable'

export function AccountFeatureConnect() {
  const { account, connect } = useSeekerWallet()

  return (
    <SpringPressable
      testID="connect-with-seeker"
      disabled={Boolean(account)}
      onPress={() => connect().catch(console.warn)}
      style={{ height: 56, justifyContent: 'center', alignItems: 'center' }}
    >
      <Text>Connect with Seeker</Text>
    </SpringPressable>
  )
}
