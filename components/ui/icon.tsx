/* The app's one icon set: Rune Icons (runeicons-react), outline style only.
 *
 * Each icon is imported from its own module, so the bundle carries only the icons
 * registered here. Never import the package root, `RuneIcon` or `searchIcons` in app
 * code: they pull in the whole set (~1.9 MB). To add an icon, import it below and add
 * it to `icons`.
 *
 * Rune components take only `size`, so this wrapper's span carries the class, colour
 * (the svg strokes in currentColor) and accessibility. No hooks: it works in server
 * and client components. */
import { Activity } from "runeicons-react/icons/Activity";
import { Archive } from "runeicons-react/icons/Archive";
import { Apple } from "runeicons-react/icons/Apple";
import { ArrowDownLeft } from "runeicons-react/icons/ArrowDownLeft";
import { ArrowDownToLine } from "runeicons-react/icons/ArrowDownToLine";
import { ArrowLeft } from "runeicons-react/icons/ArrowLeft";
import { ArrowLeftRight } from "runeicons-react/icons/ArrowLeftRight";
import { ArrowRight } from "runeicons-react/icons/ArrowRight";
import { ArrowUpRight } from "runeicons-react/icons/ArrowUpRight";
import { Calendar } from "runeicons-react/icons/Calendar";
import { ChartBar } from "runeicons-react/icons/ChartBar";
import { ChartPie } from "runeicons-react/icons/ChartPie";
import { Check } from "runeicons-react/icons/Check";
import { ChevronDown } from "runeicons-react/icons/ChevronDown";
import { ChevronLeft } from "runeicons-react/icons/ChevronLeft";
import { ChevronRight } from "runeicons-react/icons/ChevronRight";
import { ChevronUp } from "runeicons-react/icons/ChevronUp";
import { CircleAlert } from "runeicons-react/icons/CircleAlert";
import { CircleCheck } from "runeicons-react/icons/CircleCheck";
import { CircleDot } from "runeicons-react/icons/CircleDot";
import { CircleQuestionMark } from "runeicons-react/icons/CircleQuestionMark";
import { CircleUser } from "runeicons-react/icons/CircleUser";
import { CircleX } from "runeicons-react/icons/CircleX";
import { Clapperboard } from "runeicons-react/icons/Clapperboard";
import { CodeXml } from "runeicons-react/icons/CodeXml";
import { Copy } from "runeicons-react/icons/Copy";
import { CreditCard } from "runeicons-react/icons/CreditCard";
import { Eye } from "runeicons-react/icons/Eye";
import { Flag } from "runeicons-react/icons/Flag";
import { Folder } from "runeicons-react/icons/Folder";
import { Gift } from "runeicons-react/icons/Gift";
import { Globe } from "runeicons-react/icons/Globe";
import { Heart } from "runeicons-react/icons/Heart";
import { History } from "runeicons-react/icons/History";
import { House } from "runeicons-react/icons/House";
import { Info } from "runeicons-react/icons/Info";
import { LayoutGrid } from "runeicons-react/icons/LayoutGrid";
import { Library } from "runeicons-react/icons/Library";
import { Lock } from "runeicons-react/icons/Lock";
import { LogIn } from "runeicons-react/icons/LogIn";
import { LogOut } from "runeicons-react/icons/LogOut";
import { Mail } from "runeicons-react/icons/Mail";
import { Menu } from "runeicons-react/icons/Menu";
import { MessageSquare } from "runeicons-react/icons/MessageSquare";
import { Moon } from "runeicons-react/icons/Moon";
import { Plant } from "runeicons-react/icons/Plant";
import { Plus } from "runeicons-react/icons/Plus";
import { Puzzle } from "runeicons-react/icons/Puzzle";
import { Receipt } from "runeicons-react/icons/Receipt";
import { RotateCw } from "runeicons-react/icons/RotateCw";
import { Search } from "runeicons-react/icons/Search";
import { Settings } from "runeicons-react/icons/Settings";
import { ShieldCheck } from "runeicons-react/icons/ShieldCheck";
import { ShoppingBag } from "runeicons-react/icons/ShoppingBag";
import { ShoppingCart } from "runeicons-react/icons/ShoppingCart";
import { Sparkles } from "runeicons-react/icons/Sparkles";
import { Sun } from "runeicons-react/icons/Sun";
import { Tablet } from "runeicons-react/icons/Tablet";
import { Tag } from "runeicons-react/icons/Tag";
import { Trash2 } from "runeicons-react/icons/Trash2";
import { TrendingUp } from "runeicons-react/icons/TrendingUp";
import { TriangleAlert } from "runeicons-react/icons/TriangleAlert";
import { Truck } from "runeicons-react/icons/Truck";
import { Tv } from "runeicons-react/icons/Tv";
import { Users } from "runeicons-react/icons/Users";
import { Wallet } from "runeicons-react/icons/Wallet";
import { X } from "runeicons-react/icons/X";
import { Zap } from "runeicons-react/icons/Zap";
import { cn } from "@/lib/utils";
const icons = {
  Activity, Apple, Archive, ArrowDownLeft, ArrowDownToLine, ArrowLeft, ArrowLeftRight, ArrowRight, ArrowUpRight,
  Calendar, ChartBar, ChartPie, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, CircleAlert, CircleCheck,
  CircleDot, CircleQuestionMark, CircleUser, CircleX, Clapperboard, CodeXml, Copy, CreditCard,
  Eye, Flag, Folder, Gift, Globe, Heart, History, House, Info, LayoutGrid, Library, Lock,
  LogIn, LogOut, Mail, Menu, MessageSquare, Moon, Plant, Plus, Puzzle, Receipt, RotateCw, Search, Settings,
  ShieldCheck, ShoppingBag, ShoppingCart, Sparkles, Sun, Tablet, Tag, Trash2, TrendingUp, TriangleAlert,
  Truck, Tv, Users, Wallet, X, Zap,
} satisfies Record<string, (props: { size?: number }) => React.ReactElement>;

/** A registered icon name; lib code imports this type only, never the icons. */
export type IconName = keyof typeof icons;

/** The icon sizes the app uses, in px. 14 is only for icons inside small chips; 32 only for full-page states. */
export type IconSize = 14 | 16 | 18 | 20 | 24 | 32;

/**
 * One Rune icon. Decorative by default (hidden from screen readers); pass `label`
 * when the icon is the only thing saying what something is.
 */
export function Icon({ name, size = 20, className, label }: { name: IconName; size?: IconSize; className?: string; label?: string }) {
  // A bad name (say, from untyped data) falls back to the neutral tag instead of crashing the page.
  const Svg = icons[name] ?? icons.Tag;
  return (
    <span className={cn("rune-icon", className)} {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}>
      <Svg size={size} />
    </span>
  );
}
