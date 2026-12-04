import React, { useState } from 'react';
import { Wrench } from 'lucide-react';

interface OrderPhotoProps {
  src?: string;
  alt: string;
  className?: string;
}

export const OrderPhoto: React.FC<OrderPhotoProps> = ({ src, alt, className = '' }) => {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-slate-100 dark:bg-slate-800 text-slate-400 dark:text-slate-500 border border-slate-200 dark:border-slate-700 ${className}`}
      >
        <Wrench className="w-6 h-6 mb-1" aria-hidden="true" />
        <span className="text-[11px] font-medium px-2 text-center">Фото не прикреплено</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`object-cover bg-slate-100 dark:bg-slate-800 ${className}`}
    />
  );
};
