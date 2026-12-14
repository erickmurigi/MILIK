import { memo, useState } from 'react';
import { View, Text, Image, StyleSheet } from 'react-native';
import { theme } from '../../constants/theme';
import { companyLogoUri } from '../../utils/companyLogo';

/**
 * A company's logo in a white tile, falling back to the first letter of its name when there is no
 * logo or it fails to load. One component for every place a company is shown (home band, company
 * switcher, profile) so they all behave the same.
 */
export const CompanyLogo = memo(function CompanyLogo({
  logo, name, size = 42,
}: { logo?: string | null; name?: string | null; size?: number }) {
  const uri = companyLogoUri(logo);
  // remember which image failed, so switching company retries with the new logo
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const showImage = !!uri && failedUri !== uri;
  return (
    <View style={[styles.tile, { width: size, height: size, borderRadius: Math.round(size * 0.22) }]}>
      {showImage ? (
        <Image
          source={{ uri: uri as string }}
          style={{ width: size - 6, height: size - 6 }}
          resizeMode="contain"
          onError={() => setFailedUri(uri)}
          accessibilityLabel={name ? `${name} logo` : 'Company logo'}
        />
      ) : (
        <Text style={[styles.initial, { fontSize: Math.round(size * 0.43) }]}>
          {String(name || 'M').trim().charAt(0).toUpperCase() || 'M'}
        </Text>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  tile: {
    backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth, borderColor: theme.color.border,
  },
  initial: { fontWeight: '800', color: theme.color.primary },
});
