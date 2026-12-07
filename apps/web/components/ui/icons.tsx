/**
 * Central icon module. The whole app imports icons from here (by their old
 * lucide names) instead of a vendor package, so the icon set + default style
 * live in ONE place — swap the whole app's look by editing this file.
 *
 * We use Phosphor Icons in the "duotone" weight for a friendlier, more playful
 * look than the previous thin line set. Structural glyphs (arrows, carets,
 * check, close, loader…) render in "bold" because duotone looks muddy on
 * single-stroke shapes. Icons come from "@phosphor-icons/react/dist/ssr" so
 * they are safe in both Server and Client Components and stay out of the
 * client bundle's critical path.
 *
 * This file is generated from a lucide→phosphor map; edit the map/weights and
 * regenerate rather than hand-editing the exports.
 */
import React, { type ComponentType } from "react";
import type { IconProps } from "@phosphor-icons/react";
import {
  ArrowClockwise as PhArrowClockwise,
  ArrowCounterClockwise as PhArrowCounterClockwise,
  ArrowLeft as PhArrowLeft,
  ArrowRight as PhArrowRight,
  ArrowSquareOut as PhArrowSquareOut,
  ArrowUUpLeft as PhArrowUUpLeft,
  ArrowsIn as PhArrowsIn,
  ArrowsOut as PhArrowsOut,
  Bell as PhBell,
  BookOpen as PhBookOpen,
  BookmarkSimple as PhBookmarkSimple,
  Books as PhBooks,
  Atom as PhAtom,
  Calculator as PhCalculator,
  Globe as PhGlobe,
  Leaf as PhLeaf,
  MusicNotes as PhMusicNotes,
  Scales as PhScales,
  SoccerBall as PhSoccerBall,
  Translate as PhTranslate,
  Wrench as PhWrench,
  CalendarBlank as PhCalendarBlank,
  CalendarCheck as PhCalendarCheck,
  CaretDoubleRight as PhCaretDoubleRight,
  CaretDown as PhCaretDown,
  CaretLeft as PhCaretLeft,
  CaretRight as PhCaretRight,
  ChartBar as PhChartBar,
  ChatText as PhChatText,
  Check as PhCheck,
  CheckCircle as PhCheckCircle,
  CircleNotch as PhCircleNotch,
  CrosshairSimple as PhCrosshairSimple,
  ClipboardText as PhClipboardText,
  Clock as PhClock,
  Lightning as PhLightning,
  Lock as PhLock,
  ClockCounterClockwise as PhClockCounterClockwise,
  Copy as PhCopy,
  DiceFive as PhDiceFive,
  DotsSixVertical as PhDotsSixVertical,
  DotsThreeVertical as PhDotsThreeVertical,
  DownloadSimple as PhDownloadSimple,
  NotePencil as PhNotePencil,
  Wallet as PhWallet,
  Printer as PhPrinter,
  Prohibit as PhProhibit,
  Envelope as PhEnvelope,
  Eye as PhEye,
  FileText as PhFileText,
  FileXls as PhFileXls,
  Flag as PhFlag,
  Flask as PhFlask,
  FloppyDisk as PhFloppyDisk,
  FolderOpen as PhFolderOpen,
  Gift as PhGift,
  GameController as PhGameController,
  Gear as PhGear,
  GearSix as PhGearSix,
  GoogleLogo as PhGoogleLogo,
  GraduationCap as PhGraduationCap,
  GridFour as PhGridFour,
  Image as PhImage,
  Info as PhInfo,
  Laptop as PhLaptop,
  List as PhList,
  ListChecks as PhListChecks,
  MagnifyingGlass as PhMagnifyingGlass,
  Medal as PhMedal,
  MonitorPlay as PhMonitorPlay,
  MoonStars as PhMoonStars,
  Palette as PhPalette,
  PaperPlaneRight as PhPaperPlaneRight,
  Pencil as PhPencil,
  PencilSimpleLine as PhPencilSimpleLine,
  Phone as PhPhone,
  Play as PhPlay,
  Plus as PhPlus,
  PlusCircle as PhPlusCircle,
  Presentation as PhPresentation,
  PresentationChart as PhPresentationChart,
  Pulse as PhPulse,
  Question as PhQuestion,
  Robot as PhRobot,
  Scissors as PhScissors,
  SealCheck as PhSealCheck,
  ShieldCheck as PhShieldCheck,
  SignOut as PhSignOut,
  SlidersHorizontal as PhSlidersHorizontal,
  Sparkle as PhSparkle,
  SpeakerHigh as PhSpeakerHigh,
  SpeakerX as PhSpeakerX,
  SquaresFour as PhSquaresFour,
  Sun as PhSun,
  SunHorizon as PhSunHorizon,
  Star as PhStar,
  Tag as PhTag,
  Ticket as PhTicket,
  Trash as PhTrash,
  TrendDown as PhTrendDown,
  TrendUp as PhTrendUp,
  Trophy as PhTrophy,
  UploadSimple as PhUploadSimple,
  User as PhUser,
  UserMinus as PhUserMinus,
  Users as PhUsers,
  Warning as PhWarning,
  WarningCircle as PhWarningCircle,
  X as PhX,
} from "@phosphor-icons/react/dist/ssr";

/** Kept for call sites that used lucide's `LucideIcon` type. */
export type LucideIcon = ComponentType<IconProps>;

type P = ComponentType<IconProps>;
function styled(Icon: P, weight: NonNullable<IconProps["weight"]>): P {
  const Wrapped = (props: IconProps) => <Icon weight={weight} {...props} />;
  Wrapped.displayName = (Icon as { displayName?: string }).displayName ?? "Icon";
  return Wrapped;
}
const duo = (Icon: P): P => styled(Icon, "duotone");
const bold = (Icon: P): P => styled(Icon, "bold");

export const Activity = /*#__PURE__*/ duo(PhPulse);
export const AlertCircle = /*#__PURE__*/ duo(PhWarningCircle);
export const AlertTriangle = /*#__PURE__*/ duo(PhWarning);
export const ArrowLeft = /*#__PURE__*/ bold(PhArrowLeft);
export const ArrowRight = /*#__PURE__*/ bold(PhArrowRight);
export const ExternalLink = /*#__PURE__*/ bold(PhArrowSquareOut);
export const Award = /*#__PURE__*/ duo(PhMedal);
export const Ban = /*#__PURE__*/ duo(PhProhibit);
export const BarChart3 = /*#__PURE__*/ duo(PhChartBar);
export const Bell = /*#__PURE__*/ duo(PhBell);
export const Bookmark = /*#__PURE__*/ duo(PhBookmarkSimple);
export const CalendarBlank = /*#__PURE__*/ duo(PhCalendarBlank);
/** Tâm ngắm — dùng cho nút "Hôm nay": đưa tầm nhìn về đúng hôm nay. */
export const Crosshair = /*#__PURE__*/ duo(PhCrosshairSimple);
/** Buổi sáng / buổi chiều trên dải phân cách của thời khoá biểu. */
export const Sun = /*#__PURE__*/ duo(PhSun);
export const MoonStars = /*#__PURE__*/ duo(PhMoonStars);
export const SunHorizon = /*#__PURE__*/ duo(PhSunHorizon);
export const BookOpen = /*#__PURE__*/ duo(PhBookOpen);
export const Bot = /*#__PURE__*/ duo(PhRobot);
export const Calculator = /*#__PURE__*/ duo(PhCalculator);
export const CalendarCheck = /*#__PURE__*/ duo(PhCalendarCheck);
export const Check = /*#__PURE__*/ bold(PhCheck);
export const CheckCircle2 = /*#__PURE__*/ duo(PhCheckCircle);
export const ChevronDown = /*#__PURE__*/ bold(PhCaretDown);
export const ChevronLeft = /*#__PURE__*/ bold(PhCaretLeft);
export const ChevronRight = /*#__PURE__*/ bold(PhCaretRight);
export const ChevronsRight = /*#__PURE__*/ bold(PhCaretDoubleRight);
export const ClipboardList = /*#__PURE__*/ duo(PhClipboardText);
export const Clock = /*#__PURE__*/ duo(PhClock);
export const Clock3 = /*#__PURE__*/ duo(PhClock);
export const Lock = /*#__PURE__*/ duo(PhLock);
export const Zap = /*#__PURE__*/ duo(PhLightning);
export const Copy = /*#__PURE__*/ bold(PhCopy);
export const Dices = /*#__PURE__*/ duo(PhDiceFive);
export const Download = /*#__PURE__*/ bold(PhDownloadSimple);
export const Eye = /*#__PURE__*/ duo(PhEye);
export const Printer = /*#__PURE__*/ duo(PhPrinter);
export const NotebookPen = /*#__PURE__*/ duo(PhNotePencil);
export const Wallet = /*#__PURE__*/ duo(PhWallet);
export const FileBarChart = /*#__PURE__*/ duo(PhPresentationChart);
export const FileCheck2 = /*#__PURE__*/ duo(PhSealCheck);
export const FileSpreadsheet = /*#__PURE__*/ duo(PhFileXls);
export const FileText = /*#__PURE__*/ duo(PhFileText);
export const FileType2 = /*#__PURE__*/ duo(PhFileText);
export const Flag = /*#__PURE__*/ duo(PhFlag);
export const FlaskConical = /*#__PURE__*/ duo(PhFlask);
export const FolderOpen = /*#__PURE__*/ duo(PhFolderOpen);
export const Gamepad2 = /*#__PURE__*/ duo(PhGameController);
export const Gift = /*#__PURE__*/ duo(PhGift);
export const GraduationCap = /*#__PURE__*/ duo(PhGraduationCap);
export const GoogleLogo = /*#__PURE__*/ styled(PhGoogleLogo, "regular");
export const GripVertical = /*#__PURE__*/ bold(PhDotsSixVertical);
export const HelpCircle = /*#__PURE__*/ duo(PhQuestion);
export const History = /*#__PURE__*/ duo(PhClockCounterClockwise);
export const ImageIcon = /*#__PURE__*/ duo(PhImage);
export const Info = /*#__PURE__*/ duo(PhInfo);
export const Laptop = /*#__PURE__*/ duo(PhLaptop);
export const LayoutDashboard = /*#__PURE__*/ duo(PhSquaresFour);
export const LayoutGrid = /*#__PURE__*/ duo(PhGridFour);
export const Library = /*#__PURE__*/ duo(PhBooks);
export const ListChecks = /*#__PURE__*/ duo(PhListChecks);
export const Loader2 = /*#__PURE__*/ bold(PhCircleNotch);
export const LogOut = /*#__PURE__*/ bold(PhSignOut);
export const Mail = /*#__PURE__*/ duo(PhEnvelope);
export const Maximize2 = /*#__PURE__*/ bold(PhArrowsOut);
export const Medal = /*#__PURE__*/ duo(PhMedal);
export const Menu = /*#__PURE__*/ bold(PhList);
export const MessageSquare = /*#__PURE__*/ duo(PhChatText);
export const Minimize2 = /*#__PURE__*/ bold(PhArrowsIn);
export const MonitorPlay = /*#__PURE__*/ duo(PhMonitorPlay);
export const MoreVertical = /*#__PURE__*/ bold(PhDotsThreeVertical);
export const Palette = /*#__PURE__*/ duo(PhPalette);
export const Pencil = /*#__PURE__*/ bold(PhPencil);
export const PencilLine = /*#__PURE__*/ bold(PhPencilSimpleLine);
export const Phone = /*#__PURE__*/ duo(PhPhone);
export const Play = /*#__PURE__*/ duo(PhPlay);
export const Plus = /*#__PURE__*/ bold(PhPlus);
export const PlusCircle = /*#__PURE__*/ duo(PhPlusCircle);
export const Presentation = /*#__PURE__*/ duo(PhPresentation);
export const RefreshCw = /*#__PURE__*/ bold(PhArrowClockwise);
export const RotateCcw = /*#__PURE__*/ bold(PhArrowCounterClockwise);
export const Save = /*#__PURE__*/ duo(PhFloppyDisk);
export const Scissors = /*#__PURE__*/ bold(PhScissors);
export const Search = /*#__PURE__*/ bold(PhMagnifyingGlass);
export const Send = /*#__PURE__*/ bold(PhPaperPlaneRight);
export const Settings = /*#__PURE__*/ duo(PhGear);
export const Settings2 = /*#__PURE__*/ duo(PhGearSix);
export const ShieldCheck = /*#__PURE__*/ duo(PhShieldCheck);
export const SlidersHorizontal = /*#__PURE__*/ bold(PhSlidersHorizontal);
export const Sparkles = /*#__PURE__*/ duo(PhSparkle);
export const Star = /*#__PURE__*/ duo(PhStar);
export const Tag = /*#__PURE__*/ duo(PhTag);
export const Ticket = /*#__PURE__*/ duo(PhTicket);
export const Trash2 = /*#__PURE__*/ duo(PhTrash);
export const TrendingDown = /*#__PURE__*/ duo(PhTrendDown);
export const TrendingUp = /*#__PURE__*/ duo(PhTrendUp);
export const TriangleAlert = /*#__PURE__*/ duo(PhWarning);
export const Trophy = /*#__PURE__*/ duo(PhTrophy);
export const Undo2 = /*#__PURE__*/ bold(PhArrowUUpLeft);
export const Upload = /*#__PURE__*/ bold(PhUploadSimple);
export const UserMinus = /*#__PURE__*/ duo(PhUserMinus);
export const UserRound = /*#__PURE__*/ duo(PhUser);
export const Users = /*#__PURE__*/ duo(PhUsers);
export const Volume2 = /*#__PURE__*/ duo(PhSpeakerHigh);
export const VolumeX = /*#__PURE__*/ duo(PhSpeakerX);
export const X = /*#__PURE__*/ bold(PhX);

/* ------------------------------------------------------------------------ *
 * THÊM TAY — giữ lại khi sinh lại file này.
 *
 * Mười icon dưới đây không đến từ bảng ánh xạ lucide→phosphor: chúng phục vụ
 * các MÔN HỌC trong lưới thời khoá biểu (`components/timetable/subject-icon.ts`),
 * mà lucide không có khái niệm tương ứng để ánh xạ.
 *
 * Vẫn đặt ở đây thay vì nhập Phosphor thẳng trong module thời khoá biểu, vì
 * file này đang là NƠI DUY NHẤT cả ứng dụng chạm tới gói icon của nhà cung cấp
 * — đúng điều phần đầu file cam kết. Phá vỡ điều đó để tiết kiệm mười dòng là
 * đánh đổi tồi.
 * ------------------------------------------------------------------------ */
export const Atom = /*#__PURE__*/ duo(PhAtom);
export const Globe = /*#__PURE__*/ duo(PhGlobe);
export const Leaf = /*#__PURE__*/ duo(PhLeaf);
export const MusicNotes = /*#__PURE__*/ duo(PhMusicNotes);
export const Scales = /*#__PURE__*/ duo(PhScales);
export const SoccerBall = /*#__PURE__*/ duo(PhSoccerBall);
export const Translate = /*#__PURE__*/ duo(PhTranslate);
export const Wrench = /*#__PURE__*/ duo(PhWrench);
