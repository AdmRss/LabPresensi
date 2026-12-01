import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { AccountProfile } from "@/components/AccountProfile";
import { Segments } from "@/components/Interface";
import { AslabAsprakTab } from "@/features/aslab/AslabAsprakTab";
import { AslabLabTab } from "@/features/aslab/AslabLabTab";
import { AslabPraktikanTab } from "@/features/aslab/AslabPraktikanTab";
import { AslabTransferTab } from "@/features/aslab/AslabTransferTab";
import { useAuth } from "@/features/auth/AuthContext";

const TABS = [
  {
    key: "LAB",
    label: "Lab",
    symbol: { ios: "map", android: "map", web: "map" },
  },
  {
    key: "PRAKTIKAN",
    label: "Praktikan",
    symbol: { ios: "person.3", android: "groups", web: "groups" },
  },
  {
    key: "ASPRAK",
    label: "Asprak",
    symbol: { ios: "graduationcap", android: "school", web: "school" },
  },
  {
    key: "KELAS",
    label: "Kelas",
    symbol: { ios: "book", android: "menu_book", web: "book" },
  },
  {
    key: "PROFIL",
    label: "Profil",
    symbol: { ios: "person.crop.circle", android: "person", web: "person" },
  },
] as const;

type AslabTab = (typeof TABS)[number]["key"];

export function AslabTabs() {
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState<AslabTab>("LAB");

  if (!user) return null;

  return (
    <View style={styles.container}>
      <View style={styles.content}>
        {activeTab === "LAB" ? (
          <AslabLabTab />
        ) : activeTab === "PRAKTIKAN" ? (
          <AslabPraktikanTab />
        ) : activeTab === "ASPRAK" ? (
          <AslabAsprakTab />
        ) : activeTab === "KELAS" ? (
          <AslabTransferTab />
        ) : (
          <AccountProfile user={user} role="Asisten Lab" />
        )}
      </View>

      <Segments
        items={TABS}
        selected={activeTab}
        onChange={setActiveTab}
        placement="bottom"
        label="Navigasi ASLAB"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { flex: 1 },
});
