import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.shixiang.flow',
  appName: 'Task',
  webDir: 'dist',
  android: {
    allowMixedContent: true,
    backgroundColor: '#0F1217',
  },
  plugins: {
    LocalNotifications: {
      smallIcon: 'ic_stat_shixiang',
      iconColor: '#0B57D0',
    },
  },
};

export default config;
