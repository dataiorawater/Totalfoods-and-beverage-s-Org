import React, { useEffect, useRef, useState } from 'react';
import { StaffUser, StaffRole } from '../types';
import {
  Shield,
  Briefcase,
  Truck,
  Eye,
  EyeOff,
  X,
  User as UserIcon,
  LogOut,
  Camera,
  Trash2,
  KeyRound,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Lock,
  Mail,
  Phone,
  BadgeCheck,
  RotateCcw,
} from 'lucide-react';
import { UserAvatar } from './UserAvatar';
import { compressAvatarImageFile } from '../utils/geoUtils';
import { uploadUserAvatarToDrive } from '../services/googleDrive';

interface RoleSwitcherModalProps {
  isOpen: boolean;
  currentUser: StaffUser;
  staffList: StaffUser[];
  onSelectUser: (user: StaffUser) => void;
  onClose: () => void;
  onLogout?: () => void;
  onOpenUserManagement?: () => void;
  onUpdateProfile?: (updates: {
    name: string;
    phone: string;
    position: string;
    avatar: string;
  }) => Promise<void>;
  onChangePassword?: (
    currentPassword: string,
    newPassword: string
  ) => Promise<{ success: boolean; error?: string }>;
  hasExistingPassword?: boolean;
}

type ModalTab = 'profile' | 'password';

export const RoleSwitcherModal: React.FC<RoleSwitcherModalProps> = ({
  isOpen,
  currentUser,
  onClose,
  onLogout,
  onUpdateProfile,
  onChangePassword,
  hasExistingPassword = false,
}) => {
  const [activeTab, setActiveTab] = useState<ModalTab>('profile');

  // Profile form state
  const [formName, setFormName] = useState(currentUser.name || '');
  const [formPhone, setFormPhone] = useState(currentUser.phone || '');
  const [formPosition, setFormPosition] = useState(currentUser.position || '');
  const [pendingPreviewDataUrl, setPendingPreviewDataUrl] = useState<string | null>(null);
  const [avatarRemoved, setAvatarRemoved] = useState(false);
  const [isProcessingImage, setIsProcessingImage] = useState(false);
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [saveStepMessage, setSaveStepMessage] = useState('');
  const [profileError, setProfileError] = useState('');
  const [profileSuccess, setProfileSuccess] = useState('');

  // Password form state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrentPw, setShowCurrentPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);
  const [isSavingPassword, setIsSavingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [passwordSuccess, setPasswordSuccess] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Reset modal states when opened or when currentUser changes
  useEffect(() => {
    if (!isOpen) return;
    setActiveTab('profile');
    setFormName(currentUser.name || '');
    setFormPhone(currentUser.phone || '');
    setFormPosition(currentUser.position || '');
    setPendingPreviewDataUrl(null);
    setAvatarRemoved(false);
    setIsProcessingImage(false);
    setIsSavingProfile(false);
    setSaveStepMessage('');
    setProfileError('');
    setProfileSuccess('');

    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setShowCurrentPw(false);
    setShowNewPw(false);
    setShowConfirmPw(false);
    setIsSavingPassword(false);
    setPasswordError('');
    setPasswordSuccess('');
  }, [isOpen, currentUser.id, currentUser.name, currentUser.phone, currentUser.position, currentUser.avatar]);

  // Close on Escape when not actively saving
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSavingProfile && !isSavingPassword) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isSavingProfile, isSavingPassword, onClose]);

  if (!isOpen) return null;

  const isBusy = isSavingProfile || isSavingPassword || isProcessingImage;

  const effectiveAvatarForPreview = avatarRemoved
    ? ''
    : pendingPreviewDataUrl || currentUser.avatar || '';

  const hasProfileChanges =
    formName.trim() !== (currentUser.name || '').trim() ||
    formPhone.trim() !== (currentUser.phone || '').trim() ||
    formPosition.trim() !== (currentUser.position || '').trim() ||
    Boolean(pendingPreviewDataUrl) ||
    (avatarRemoved && Boolean((currentUser.avatar || '').trim()));

  const getRoleBadge = (role: StaffRole) => {
    switch (role) {
      case 'admin':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-purple-50 text-purple-800 border border-purple-200">
            <Shield className="w-3 h-3 text-purple-600" />
            ผู้ดูแลระบบสูงสุด (Admin)
          </span>
        );
      case 'manager':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-blue-50 text-[#1D4ED8] border border-blue-200">
            <Briefcase className="w-3 h-3 text-[#1D4ED8]" />
            ผู้จัดการฝ่ายขาย (Manager)
          </span>
        );
      case 'sales':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-blue-50 text-[#1D4ED8] border border-blue-200">
            <Briefcase className="w-3 h-3 text-[#1D4ED8]" />
            พนักงานขาย (Sales)
          </span>
        );
      case 'delivery':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
            <Truck className="w-3 h-3 text-amber-600" />
            ทีมจัดส่ง (Logistics)
          </span>
        );
      case 'viewer':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#F1F5F9] text-[#0F172A] border border-slate-200">
            <Eye className="w-3 h-3 text-slate-600" />
            ผู้ตรวจสอบ / บัญชี (Viewer)
          </span>
        );
      default:
        return null;
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Reset input value so selecting the same file again still triggers onChange
    e.target.value = '';
    if (!file) return;

    setProfileError('');
    setProfileSuccess('');
    setIsProcessingImage(true);
    try {
      const croppedDataUrl = await compressAvatarImageFile(file, 320, 0.82);
      setPendingPreviewDataUrl(croppedDataUrl);
      setAvatarRemoved(false);
    } catch (err: any) {
      setProfileError(err?.message || 'ไม่สามารถอ่านไฟล์รูปภาพได้ กรุณาลองไฟล์อื่น');
    } finally {
      setIsProcessingImage(false);
    }
  };

  const handleRemoveAvatar = () => {
    setProfileError('');
    setProfileSuccess('');
    setPendingPreviewDataUrl(null);
    setAvatarRemoved(true);
  };

  const handleRevertAvatar = () => {
    setProfileError('');
    setProfileSuccess('');
    setPendingPreviewDataUrl(null);
    setAvatarRemoved(false);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onUpdateProfile) return;

    const trimmedName = formName.trim();
    const trimmedPhone = formPhone.trim();
    const trimmedPosition = formPosition.trim();

    if (!trimmedName) {
      setProfileError('กรุณาระบุชื่อ-นามสกุล');
      return;
    }

    setProfileError('');
    setProfileSuccess('');
    setIsSavingProfile(true);

    try {
      let nextAvatar = avatarRemoved ? '' : currentUser.avatar || '';

      if (pendingPreviewDataUrl) {
        setSaveStepMessage('กำลังอัปโหลดรูปไป Google Drive...');
        const uploaded = await uploadUserAvatarToDrive(pendingPreviewDataUrl, {
          id: currentUser.id,
          name: trimmedName,
        });
        nextAvatar = uploaded.webViewLink || uploaded.thumbnailUrl || '';
      }

      setSaveStepMessage('กำลังบันทึกข้อมูลลงระบบ...');
      await onUpdateProfile({
        name: trimmedName,
        phone: trimmedPhone,
        position: trimmedPosition,
        avatar: nextAvatar,
      });

      setPendingPreviewDataUrl(null);
      setAvatarRemoved(false);
      setProfileSuccess('บันทึกข้อมูลส่วนตัวเรียบร้อยแล้ว');
    } catch (err: any) {
      setProfileError(err?.message || 'เกิดข้อผิดพลาดในการบันทึกข้อมูล กรุณาลองใหม่อีกครั้ง');
    } finally {
      setIsSavingProfile(false);
      setSaveStepMessage('');
    }
  };

  const handleSavePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onChangePassword) return;

    setPasswordError('');
    setPasswordSuccess('');

    if (hasExistingPassword && !currentPassword.trim()) {
      setPasswordError('กรุณากรอกรหัสผ่านปัจจุบัน');
      return;
    }
    if (newPassword.trim().length < 6) {
      setPasswordError('รหัสผ่านใหม่ต้องมีความยาวอย่างน้อย 6 ตัวอักษร');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('รหัสผ่านใหม่และการยืนยันรหัสผ่านไม่ตรงกัน');
      return;
    }

    setIsSavingPassword(true);
    try {
      const result = await onChangePassword(currentPassword, newPassword.trim());
      if (!result.success) {
        setPasswordError(result.error || 'ไม่สามารถเปลี่ยนรหัสผ่านได้');
        return;
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordSuccess('เปลี่ยนรหัสผ่านเรียบร้อยแล้ว');
    } catch (err: any) {
      setPasswordError(err?.message || 'เกิดข้อผิดพลาดในการเปลี่ยนรหัสผ่าน');
    } finally {
      setIsSavingPassword(false);
    }
  };

  return (
    <div
      id="role-switcher-overlay"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 gpu-layer animate-in fade-in duration-150"
      onClick={() => {
        if (!isBusy) onClose();
      }}
    >
      <div
        id="role-switcher-card"
        className="w-full max-w-lg bg-[#FFFFFF] rounded-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-slate-200/80 flex items-center justify-between bg-[#F1F5F9]">
          <h3 className="text-base sm:text-[17px] font-bold text-[#0F172A] flex items-center gap-2">
            <UserIcon className="w-5 h-5 text-[#2563EB]" />
            <span>โปรไฟล์และบัญชีผู้ใช้งาน</span>
          </h3>
          <button
            id="close-role-switcher-btn"
            type="button"
            disabled={isBusy}
            onClick={onClose}
            className="text-slate-500 hover:text-[#0F172A] p-1.5 rounded-lg hover:bg-[#FFFFFF] transition-colors cursor-pointer disabled:opacity-40"
            aria-label="ปิดหน้าต่าง"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Segmented Tab Bar */}
        <div className="px-4 sm:px-5 pt-3.5 bg-[#FFFFFF] border-b border-slate-200/80">
          <div className="flex items-center gap-1.5">
            <button
              id="tab-profile-info"
              type="button"
              onClick={() => {
                setActiveTab('profile');
                setPasswordError('');
                setPasswordSuccess('');
              }}
              className={`flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-[13px] font-semibold border-b-2 transition-colors cursor-pointer ${
                activeTab === 'profile'
                  ? 'border-[#2563EB] text-[#2563EB]'
                  : 'border-transparent text-slate-500 hover:text-[#0F172A]'
              }`}
            >
              <UserIcon className="w-3.5 h-3.5" />
              <span>ข้อมูลส่วนตัว</span>
            </button>
            <button
              id="tab-profile-password"
              type="button"
              onClick={() => {
                setActiveTab('password');
                setProfileError('');
                setProfileSuccess('');
              }}
              className={`flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-[13px] font-semibold border-b-2 transition-colors cursor-pointer ${
                activeTab === 'password'
                  ? 'border-[#2563EB] text-[#2563EB]'
                  : 'border-transparent text-slate-500 hover:text-[#0F172A]'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>เปลี่ยนรหัสผ่าน</span>
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="p-4 sm:p-5 overflow-y-auto bg-[#FFFFFF]">
          {activeTab === 'profile' ? (
            <form onSubmit={handleSaveProfile} className="space-y-4">
              {/* Avatar & Identity Header */}
              <div className="flex flex-col sm:flex-row items-center sm:items-start gap-4 pb-4 border-b border-slate-200/80">
                <div className="flex flex-col items-center gap-2 shrink-0">
                  <div className="relative group">
                    <button
                      id="btn-pick-avatar"
                      type="button"
                      disabled={isBusy}
                      onClick={() => fileInputRef.current?.click()}
                      className="relative rounded-full focus:outline-none focus:ring-2 focus:ring-[#2563EB] focus:ring-offset-2 cursor-pointer disabled:cursor-not-allowed"
                      title="คลิกเพื่อเปลี่ยนรูปโปรไฟล์"
                    >
                      <UserAvatar
                        name={formName || currentUser.name}
                        avatar={effectiveAvatarForPreview}
                        size="xl"
                        className="ring-2 ring-slate-200 group-hover:ring-[#2563EB] transition-all"
                      />
                      <div className="absolute inset-0 rounded-full bg-slate-900/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                        <Camera className="w-6 h-6 text-white" />
                      </div>
                      {(isProcessingImage || isSavingProfile) && (
                        <div className="absolute inset-0 rounded-full bg-slate-900/55 flex items-center justify-center">
                          <Loader2 className="w-6 h-6 text-white animate-spin" />
                        </div>
                      )}
                      <span className="absolute bottom-0 right-0 w-7 h-7 rounded-full bg-[#2563EB] text-white flex items-center justify-center border-2 border-white shadow-sm group-hover:bg-[#1D4ED8] transition-colors">
                        <Camera className="w-3.5 h-3.5" />
                      </span>
                    </button>
                    <input
                      ref={fileInputRef}
                      id="input-avatar-file"
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={handleFileChange}
                      className="hidden"
                    />
                  </div>

                  {/* Quick photo controls */}
                  <div className="flex items-center gap-2 text-[11px]">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => fileInputRef.current?.click()}
                      className="text-[#2563EB] hover:text-[#1D4ED8] font-semibold cursor-pointer disabled:opacity-50"
                    >
                      เปลี่ยนรูป
                    </button>
                    {(pendingPreviewDataUrl || avatarRemoved) && (
                      <>
                        <span className="text-slate-300">•</span>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={handleRevertAvatar}
                          className="text-slate-500 hover:text-slate-700 font-medium inline-flex items-center gap-0.5 cursor-pointer disabled:opacity-50"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>คืนค่า</span>
                        </button>
                      </>
                    )}
                    {effectiveAvatarForPreview && (
                      <>
                        <span className="text-slate-300">•</span>
                        <button
                          id="btn-remove-avatar"
                          type="button"
                          disabled={isBusy}
                          onClick={handleRemoveAvatar}
                          className="text-rose-600 hover:text-rose-700 font-medium inline-flex items-center gap-0.5 cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>ลบรูป</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <div className="min-w-0 flex-1 text-center sm:text-left space-y-1.5 pt-0.5">
                  <div className="text-base font-bold text-[#0F172A] truncate">
                    {formName.trim() || currentUser.name}
                  </div>
                  {(formPosition.trim() || currentUser.position) && (
                    <div className="text-xs font-medium text-slate-600 truncate">
                      {formPosition.trim() || currentUser.position}
                    </div>
                  )}
                  {currentUser.email && (
                    <div className="text-xs text-slate-500 flex items-center justify-center sm:justify-start gap-1.5 truncate">
                      <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="truncate">{currentUser.email}</span>
                    </div>
                  )}
                  <div className="pt-1 flex justify-center sm:justify-start">
                    {getRoleBadge(currentUser.role)}
                  </div>
                  <p className="text-[11px] text-slate-400 pt-0.5">
                    รองรับ JPG, PNG, WebP (ครอปจัตุรัสอัตโนมัติและเก็บลง Google Drive)
                  </p>
                </div>
              </div>

              {/* Editable Form Fields */}
              <div className="space-y-3.5">
                <div>
                  <label
                    htmlFor="input-profile-name"
                    className="block text-xs font-semibold text-slate-700 mb-1.5"
                  >
                    ชื่อ-นามสกุล <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="input-profile-name"
                    type="text"
                    required
                    maxLength={80}
                    disabled={isBusy}
                    value={formName}
                    onChange={(e) => {
                      setFormName(e.target.value);
                      setProfileError('');
                      setProfileSuccess('');
                    }}
                    placeholder="ระบุชื่อ-นามสกุลที่แสดงในระบบ"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-[#0F172A] bg-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB] transition-colors disabled:bg-slate-50"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label
                      htmlFor="input-profile-position"
                      className="block text-xs font-semibold text-slate-700 mb-1.5"
                    >
                      ตำแหน่งงาน
                    </label>
                    <div className="relative">
                      <BadgeCheck className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="input-profile-position"
                        type="text"
                        maxLength={60}
                        disabled={isBusy}
                        value={formPosition}
                        onChange={(e) => {
                          setFormPosition(e.target.value);
                          setProfileError('');
                          setProfileSuccess('');
                        }}
                        placeholder="เช่น พนักงานขายอาวุโส"
                        className="w-full pl-9 pr-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-[#0F172A] bg-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB] transition-colors disabled:bg-slate-50"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="input-profile-phone"
                      className="block text-xs font-semibold text-slate-700 mb-1.5"
                    >
                      เบอร์โทรศัพท์
                    </label>
                    <div className="relative">
                      <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="input-profile-phone"
                        type="tel"
                        maxLength={25}
                        disabled={isBusy}
                        value={formPhone}
                        onChange={(e) => {
                          setFormPhone(e.target.value);
                          setProfileError('');
                          setProfileSuccess('');
                        }}
                        placeholder="เช่น 081-234-5678"
                        className="w-full pl-9 pr-3.5 py-2.5 rounded-xl border border-slate-200 text-sm text-[#0F172A] tabular-nums bg-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB] transition-colors disabled:bg-slate-50"
                      />
                    </div>
                  </div>
                </div>

                {/* Locked Account Identity Note */}
                <div className="px-3.5 py-2.5 rounded-xl bg-[#F1F5F9] border border-slate-200/80 flex items-center gap-2 text-[11px] text-slate-600">
                  <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span>
                    อีเมลเข้าสู่ระบบและระดับสิทธิ์ (Role) จัดการโดยผู้ดูแลระบบเท่านั้นเพื่อความปลอดภัย
                  </span>
                </div>
              </div>

              {/* Status Messages */}
              {profileError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span className="leading-relaxed">{profileError}</span>
                </div>
              )}

              {profileSuccess && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-700 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>{profileSuccess}</span>
                </div>
              )}

              {/* Submit Button */}
              {onUpdateProfile && (
                <div className="pt-1 flex items-center justify-between gap-3">
                  <div className="text-xs text-slate-500 truncate">
                    {isSavingProfile && saveStepMessage ? (
                      <span className="inline-flex items-center gap-1.5 text-[#2563EB] font-medium">
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                        <span>{saveStepMessage}</span>
                      </span>
                    ) : pendingPreviewDataUrl ? (
                      <span className="text-amber-600 font-medium">
                        มีรูปโปรไฟล์ใหม่ที่ยังไม่ได้บันทึก
                      </span>
                    ) : null}
                  </div>
                  <button
                    id="btn-save-own-profile"
                    type="submit"
                    disabled={isBusy || !hasProfileChanges}
                    className="px-4 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs sm:text-sm font-semibold transition-colors inline-flex items-center gap-2 shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isSavingProfile ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>กำลังบันทึก...</span>
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="w-4 h-4" />
                        <span>บันทึกข้อมูล</span>
                      </>
                    )}
                  </button>
                </div>
              )}
            </form>
          ) : (
            /* Password Change Tab */
            <form onSubmit={handleSavePassword} className="space-y-4">
              {!hasExistingPassword && (
                <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-xs text-[#1D4ED8] flex items-start gap-2">
                  <KeyRound className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    บัญชีนี้ยังไม่ได้ตั้งรหัสผ่าน สามารถกำหนดรหัสผ่านใหม่เพื่อใช้เข้าสู่ระบบได้ทันที
                  </span>
                </div>
              )}

              {hasExistingPassword && (
                <div>
                  <label
                    htmlFor="input-current-password"
                    className="block text-xs font-semibold text-slate-700 mb-1.5"
                  >
                    รหัสผ่านปัจจุบัน <span className="text-rose-500">*</span>
                  </label>
                  <div className="relative">
                    <input
                      id="input-current-password"
                      type={showCurrentPw ? 'text' : 'password'}
                      autoComplete="current-password"
                      disabled={isSavingPassword}
                      value={currentPassword}
                      onChange={(e) => {
                        setCurrentPassword(e.target.value);
                        setPasswordError('');
                        setPasswordSuccess('');
                      }}
                      placeholder="กรอกรหัสผ่านเดิมเพื่อยืนยันตัวตน"
                      className="w-full pl-3.5 pr-10 py-2.5 rounded-xl border border-slate-200 text-sm text-[#0F172A] bg-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB] transition-colors disabled:bg-slate-50"
                    />
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={() => setShowCurrentPw((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
                      aria-label={showCurrentPw ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
                    >
                      {showCurrentPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              )}

              <div>
                <label
                  htmlFor="input-new-password"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  รหัสผ่านใหม่ <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <input
                    id="input-new-password"
                    type={showNewPw ? 'text' : 'password'}
                    autoComplete="new-password"
                    disabled={isSavingPassword}
                    value={newPassword}
                    onChange={(e) => {
                      setNewPassword(e.target.value);
                      setPasswordError('');
                      setPasswordSuccess('');
                    }}
                    placeholder="กำหนดรหัสผ่านใหม่อย่างน้อย 6 ตัวอักษร"
                    className="w-full pl-3.5 pr-10 py-2.5 rounded-xl border border-slate-200 text-sm text-[#0F172A] bg-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB] transition-colors disabled:bg-slate-50"
                  />
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={() => setShowNewPw((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
                    aria-label={showNewPw ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
                  >
                    {showNewPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="input-confirm-password"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  ยืนยันรหัสผ่านใหม่ <span className="text-rose-500">*</span>
                </label>
                <div className="relative">
                  <input
                    id="input-confirm-password"
                    type={showConfirmPw ? 'text' : 'password'}
                    autoComplete="new-password"
                    disabled={isSavingPassword}
                    value={confirmPassword}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value);
                      setPasswordError('');
                      setPasswordSuccess('');
                    }}
                    placeholder="กรอกรหัสผ่านใหม่อีกครั้ง"
                    className="w-full pl-3.5 pr-10 py-2.5 rounded-xl border border-slate-200 text-sm text-[#0F172A] bg-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB] transition-colors disabled:bg-slate-50"
                  />
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={() => setShowConfirmPw((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
                    aria-label={showConfirmPw ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
                  >
                    {showConfirmPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {passwordError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{passwordError}</span>
                </div>
              )}

              {passwordSuccess && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-700 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>{passwordSuccess}</span>
                </div>
              )}

              {onChangePassword && (
                <div className="pt-1 flex justify-end">
                  <button
                    id="btn-save-own-password"
                    type="submit"
                    disabled={
                      isSavingPassword ||
                      !newPassword.trim() ||
                      !confirmPassword.trim() ||
                      (hasExistingPassword && !currentPassword.trim())
                    }
                    className="px-4 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs sm:text-sm font-semibold transition-colors inline-flex items-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isSavingPassword ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>กำลังบันทึก...</span>
                      </>
                    ) : (
                      <>
                        <KeyRound className="w-4 h-4" />
                        <span>บันทึกรหัสผ่านใหม่</span>
                      </>
                    )}
                  </button>
                </div>
              )}
            </form>
          )}
        </div>

        {/* Footer with Logout Option */}
        <div className="px-4 sm:px-5 py-3 sm:py-3.5 bg-[#F1F5F9] border-t border-slate-200/80 flex items-center justify-between text-xs text-slate-500">
          {onLogout ? (
            <button
              id="btn-logout-from-switcher"
              type="button"
              disabled={isBusy}
              onClick={() => {
                onClose();
                onLogout();
              }}
              className="flex items-center gap-1.5 px-3.5 py-2 text-rose-600 hover:text-rose-700 bg-[#FFFFFF] hover:bg-rose-50 border border-rose-200 rounded-xl font-semibold transition-colors cursor-pointer disabled:opacity-50"
            >
              <LogOut className="w-4 h-4" />
              <span>ออกจากระบบ</span>
            </button>
          ) : (
            <div />
          )}

          <button
            id="close-role-btn-footer"
            type="button"
            disabled={isBusy}
            onClick={onClose}
            className="px-4 py-2 bg-[#FFFFFF] border border-slate-200 rounded-xl text-[#0F172A] font-semibold hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-50"
          >
            ปิด
          </button>
        </div>
      </div>
    </div>
  );
};
