import { Stack } from 'expo-router';
import { stackScreenOptions } from '../../../constants/theme';


export default function InventoryLayout() {
  return (
    <Stack
      screenOptions={stackScreenOptions}
    >
      <Stack.Screen name="index"                  options={{ title: 'Inventory'        }} />
      <Stack.Screen name="products/index"         options={{ title: 'Products'         }} />
      <Stack.Screen name="products/[id]"          options={{ title: 'Product'          }} />
      <Stack.Screen name="products/form"          options={{ title: 'Product'          }} />
      <Stack.Screen name="suppliers/index"        options={{ title: 'Suppliers'        }} />
      <Stack.Screen name="suppliers/[id]"         options={{ title: 'Supplier'         }} />
      <Stack.Screen name="suppliers/form"         options={{ title: 'Supplier'         }} />
      <Stack.Screen name="purchase-orders/index"  options={{ title: 'Purchase Orders'  }} />
      <Stack.Screen name="purchase-orders/[id]"   options={{ title: 'Purchase Order'   }} />
      <Stack.Screen name="purchase-orders/form"   options={{ title: 'Purchase Order'   }} />
      <Stack.Screen name="low-stock/index"        options={{ title: 'Low Stock'        }} />
      <Stack.Screen name="stock-movements/index"  options={{ title: 'Stock Movements'  }} />
      <Stack.Screen name="stock-entries/new"      options={{ title: 'Stock Entry'      }} />
      <Stack.Screen name="stock-takes/index"      options={{ title: 'Stock Takes'      }} />
      <Stack.Screen name="stock-takes/[id]"       options={{ title: 'Stock Take'       }} />
      <Stack.Screen name="transfers/index"        options={{ title: 'Transfers'        }} />
      <Stack.Screen name="transfers/[id]"         options={{ title: 'Transfer'         }} />
      <Stack.Screen name="transfers/form"         options={{ title: 'Transfer'         }} />
      <Stack.Screen name="expiring/index"         options={{ title: 'Expiring Stock'   }} />
      <Stack.Screen name="serials/index"          options={{ title: 'Serial Numbers'   }} />
      <Stack.Screen name="serials/[serial]"       options={{ title: 'Serial Number'    }} />
      <Stack.Screen name="valuation/index"        options={{ title: 'Stock Valuation'  }} />
      <Stack.Screen name="shifts/index"           options={{ title: 'Till Shifts'      }} />
      <Stack.Screen name="shifts/[id]"            options={{ title: 'Shift'            }} />
      <Stack.Screen name="pos-sales/index"        options={{ title: 'POS Sales'        }} />
      <Stack.Screen name="returns/index"          options={{ title: 'Returns'          }} />
      <Stack.Screen name="returns/[id]"           options={{ title: 'Return'           }} />
    </Stack>
  );
}
