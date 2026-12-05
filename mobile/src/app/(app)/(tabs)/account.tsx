import { Text } from 'react-native';

import { useMeQuery } from '@/api/api';
import { Button, Card, Screen, Title, styles } from '@/components/ui';
import { API_URL } from '@/lib/config';
import { useAppDispatch } from '@/store';
import { endSession } from '@/store/session';

export default function AccountScreen() {
  const dispatch = useAppDispatch();
  const { data: me } = useMeQuery();

  return (
    <Screen>
      <Title>Account</Title>
      <Card title="Business">
        <Text style={styles.body}>{me?.business.name ?? '–'}</Text>
        <Text style={styles.muted}>{me?.email ?? ''}</Text>
      </Card>
      <Card title="Server">
        <Text style={styles.muted}>{API_URL}</Text>
      </Card>
      <Button label="Log out" variant="secondary" onPress={() => dispatch(endSession())} />
    </Screen>
  );
}
