import React from "react";
import * as ReactDOMClient from "react-dom/client";
import "./index.css";
import { App } from "./App";

import { MetricCard } from "@/components/metric-card";
import { SplitCard } from "@/components/split-card";
import { SparklineTable } from "@/components/sparkline-table";
import { LiquidSlider } from "@/components/liquid-slider";
import { LiquidSegments } from "@/components/liquid-segments";
import { LiquidSwitch } from "@/components/liquid-switch";
import { LiquidProgress } from "@/components/liquid-progress";
import { StatusPill } from "@/components/status-pill";
import { MiniSparkline } from "@/components/mini-sparkline";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

(window as any).__InexoPlannerUIKit = {
  MetricCard,
  SplitCard,
  SparklineTable,
  LiquidSlider,
  LiquidSegments,
  LiquidSwitch,
  LiquidProgress,
  StatusPill,
  MiniSparkline,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Badge,
  Button,
  Separator,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsList,
  TabsPanel,
  TabsTab,
  Input,
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
};

ReactDOMClient.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
